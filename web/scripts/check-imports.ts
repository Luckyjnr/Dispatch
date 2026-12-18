import { readFileSync, readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import {
  dirname,
  extname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import type { Rule } from 'eslint';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const builtins = new Set(
  builtinModules.map((name) => name.replace(/^node:/, '')),
);
const backendReference = /\bsrc[/\\]/;
const textExtensions = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.md',
  '.svg',
]);
const codeExtensions = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
]);
const ignored = new Set(['node_modules', '.next', '.git', 'dist', 'coverage']);
function inside(path: string, directory: string): boolean {
  const part = relative(directory, path);
  return (
    part === '' ||
    (!isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`))
  );
}
export function declaredWebPackages(root: string): ReadonlySet<string> {
  const info = JSON.parse(
    readFileSync(resolve(root, 'web/package.json'), 'utf8'),
  ) as Record<string, Record<string, unknown> | undefined>;
  return new Set(
    [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ].flatMap((key) => Object.keys(info[key] ?? {})),
  );
}
export function webImportProblem(
  specifier: string,
  file: string,
  root: string,
  packages: ReadonlySet<string>,
): string | null {
  const path = specifier.replaceAll('\\', '/');
  if (backendReference.test(path))
    return 'Backend source references are not allowed.';
  if (path.startsWith('.')) {
    const target = resolve(dirname(file), path);
    return inside(target, resolve(root, 'web')) ||
      inside(target, resolve(root, 'shared'))
      ? null
      : 'Relative imports must stay inside web or shared.';
  }
  if (isAbsolute(path) || path.startsWith('file:'))
    return 'Use relative imports inside web or shared instead of absolute file paths.';
  if (builtins.has(path.replace(/^node:/, ''))) return null;
  const parts = path.split('/');
  const name = path.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return name && packages.has(name)
    ? null
    : 'Import only Node builtins, declared web dependencies, or relative web/shared modules.';
}
export type BoundaryIssue = { file: string; line: number; message: string };
export function inspectWebSource(
  file: string,
  text: string,
  root: string,
  packages: ReadonlySet<string>,
): BoundaryIssue[] {
  const errors: BoundaryIssue[] = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function check(value: string | undefined, pos: number) {
    const problem =
      value === undefined
        ? 'Computed module paths cannot be checked; use a literal import.'
        : webImportProblem(value, file, root, packages);
    if (problem)
      errors.push({
        file,
        line: source.getLineAndCharacterOfPosition(Math.max(0, pos)).line + 1,
        message: problem,
      });
  }
  const backend = backendReference.exec(text);
  if (backend)
    errors.push({
      file,
      line: source.getLineAndCharacterOfPosition(backend.index).line + 1,
      message:
        'Backend source references are not allowed, including in configuration or comments.',
    });
  if (codeExtensions.has(extname(file))) {
    function visit(node: ts.Node) {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier
      )
        check(
          ts.isStringLiteralLike(node.moduleSpecifier)
            ? node.moduleSpecifier.text
            : undefined,
          node.getStart(source),
        );
      if (ts.isImportTypeNode(node))
        check(
          ts.isLiteralTypeNode(node.argument) &&
            ts.isStringLiteralLike(node.argument.literal)
            ? node.argument.literal.text
            : undefined,
          node.getStart(source),
        );
      if (ts.isExternalModuleReference(node))
        check(
          ts.isStringLiteralLike(node.expression)
            ? node.expression.text
            : undefined,
          node.getStart(source),
        );
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (
          callee.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(callee) && callee.text === 'require') ||
          (ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            callee.expression.text === 'require' &&
            callee.name.text === 'resolve')
        ) {
          const first = node.arguments[0];
          check(
            first && ts.isStringLiteralLike(first) ? first.text : undefined,
            node.getStart(source),
          );
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    for (const reference of source.referencedFiles)
      check(reference.fileName, reference.pos);
  }
  if (extname(file) === '.css')
    for (const match of text.matchAll(
      /@(?:import|reference)\s+(?:url\(\s*)?["']([^"']+)["']/g,
    ))
      check(match[1], match.index);
  return errors;
}
export function checkWebImports(root = repoRoot): {
  checked: number;
  issues: BoundaryIssue[];
} {
  const packages = declaredWebPackages(root),
    issues: BoundaryIssue[] = [];
  let checked = 0;
  function walk(folder: string) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (ignored.has(entry.name) || entry.name.startsWith('.env')) continue;
      const file = resolve(folder, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && textExtensions.has(extname(file))) {
        checked += 1;
        issues.push(
          ...inspectWebSource(file, readFileSync(file, 'utf8'), root, packages),
        );
      }
    }
  }
  walk(resolve(root, 'web'));
  walk(resolve(root, 'shared'));
  return { checked, issues };
}
function literalText(node: unknown): string | undefined {
  if (typeof node !== 'object' || node === null) return undefined;
  if ('value' in node && typeof node.value === 'string') return node.value;
  if ('literal' in node) return literalText(node.literal);
  if ('argument' in node) return literalText(node.argument);
  return undefined;
}
export const webBoundaryRule: Rule.RuleModule = {
  meta: { type: 'problem', schema: [], messages: { boundary: '{{reason}}' } },
  create(context) {
    const packages = declaredWebPackages(repoRoot);
    function check(node: unknown, line = 1, column = 0) {
      const value = literalText(node);
      const reason =
        value === undefined
          ? 'Computed module paths cannot be checked; use a literal import.'
          : webImportProblem(value, context.filename, repoRoot, packages);
      if (reason)
        context.report({
          loc: { line, column },
          messageId: 'boundary',
          data: { reason },
        });
    }
    return {
      ImportDeclaration(node) {
        check(node.source, node.loc?.start.line, node.loc?.start.column);
      },
      ExportNamedDeclaration(node) {
        if (node.source)
          check(node.source, node.loc?.start.line, node.loc?.start.column);
      },
      ExportAllDeclaration(node) {
        check(node.source, node.loc?.start.line, node.loc?.start.column);
      },
      ImportExpression(node) {
        check(node.source, node.loc?.start.line, node.loc?.start.column);
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require')
          check(
            node.arguments[0],
            node.loc?.start.line,
            node.loc?.start.column,
          );
      },
      TSImportType(node: unknown) {
        check(node);
      },
      'Program:exit'() {
        if (backendReference.test(context.sourceCode.text))
          context.report({
            loc: { line: 1, column: 0 },
            messageId: 'boundary',
            data: { reason: 'Backend source references are not allowed.' },
          });
      },
    };
  },
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const { checked, issues } = checkWebImports();
  for (const issue of issues)
    console.error(
      `${relative(repoRoot, issue.file)}:${String(issue.line)}: ${issue.message}`,
    );
  if (issues.length) process.exitCode = 1;
  else
    console.log(`Web import boundary check passed (${String(checked)} files).`);
}
