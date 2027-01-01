import ts from '@typescript/typescript6'

type Bound = ts.Identifier | undefined

function inName(name: ts.Node | undefined, text: string): Bound {
  if (name === undefined) return undefined
  if (ts.isIdentifier(name)) return name.text === text ? name : undefined
  if (!ts.isObjectBindingPattern(name) && !ts.isArrayBindingPattern(name)) return undefined
  return firstOf(name.elements, element =>
    ts.isBindingElement(element) ? inName(element.name, text) : undefined,
  )
}

function firstOf<T>(items: readonly T[], find: (item: T) => Bound): Bound {
  for (const item of items) {
    const found = find(item)
    if (found !== undefined) return found
  }
  return undefined
}

const inList = (list: ts.Node | undefined, text: string): Bound =>
  list !== undefined && ts.isVariableDeclarationList(list)
    ? firstOf(list.declarations, declaration => inName(declaration.name, text))
    : undefined

function inImport({ importClause }: ts.ImportDeclaration, text: string): Bound {
  if (importClause === undefined) return undefined
  const { name, namedBindings } = importClause
  const found = inName(name, text)
  if (found !== undefined || namedBindings === undefined) return found
  return ts.isNamespaceImport(namedBindings)
    ? inName(namedBindings.name, text)
    : firstOf<ts.ImportSpecifier>(namedBindings.elements, each => inName(each.name, text))
}

function inStatement(statement: ts.Statement, text: string): Bound {
  if (ts.isVariableStatement(statement)) return inList(statement.declarationList, text)
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement))
    return inName(statement.name, text)
  return ts.isImportDeclaration(statement) ? inImport(statement, text) : undefined
}

function inScope(scope: ts.Node, text: string): Bound {
  if (ts.isFunctionLike(scope))
    return firstOf(scope.parameters, parameter => inName(parameter.name, text))
  if (ts.isCatchClause(scope)) return inName(scope.variableDeclaration?.name, text)
  if (ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope))
    return inList(scope.initializer, text)
  return ts.isBlock(scope) || ts.isSourceFile(scope)
    ? firstOf(scope.statements, statement => inStatement(statement, text))
    : undefined
}

/** The name an expression comes down to, through its wraps and the variables it was given to; itself a global or what `localBinding` tells. */
export function originalName(
  expression: ts.Expression,
  seen = new Set<ts.Node>(),
): ts.Identifier | undefined {
  if (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isNonNullExpression(expression)
  )
    return originalName(expression.expression, seen)
  if (!ts.isIdentifier(expression)) return undefined
  const initializer = localInitializer(expression)
  if (initializer === undefined || seen.has(initializer)) return expression
  return originalName(initializer, seen.add(initializer))
}

/** What gives this name here, by scope: the variable, the parameter, the part of a pattern, the function or the import it names. None: it is global, or unknown. */
export function localBinding(identifier: ts.Identifier): ts.Node | undefined {
  for (let scope: ts.Node | undefined = identifier.parent; scope; scope = scope.parent) {
    const bound = inScope(scope, identifier.text)
    if (bound !== undefined) return bound.parent
  }
  return undefined
}

function localInitializer(identifier: ts.Identifier): ts.Expression | undefined {
  const binding = localBinding(identifier)
  return binding !== undefined && ts.isVariableDeclaration(binding)
    ? binding.initializer
    : undefined
}

export function localValue(
  expression: ts.Expression,
  seen = new Set<ts.Node>(),
): ts.Expression | undefined {
  if (seen.has(expression)) return undefined
  seen.add(expression)
  if (ts.isIdentifier(expression)) {
    const initializer = localInitializer(expression)
    return initializer === undefined ? undefined : localValue(initializer, seen)
  }
  if (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  )
    return localValue(expression.expression, seen)
  return expression
}

export function callName(expression: ts.Expression): string | undefined {
  return ts.isIdentifier(expression)
    ? expression.text
    : ts.isPropertyAccessExpression(expression)
      ? expression.name.text
      : undefined
}
