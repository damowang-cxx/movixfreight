import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

test('创建运单的 Hook 不得放在客户查找等回调中，避免切换客户改变调用顺序', () => {
  const file = ts.createSourceFile('admin-app.tsx', readFileSync(new URL('../src/admin-app.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const component = file.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'CreateOrderFlow');
  assert.ok(component?.body, '创建运单组件应存在');
  const invalid: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
      if (/^use[A-Z]/.test(name)) {
        let parent = node.parent;
        while (parent && parent !== component) {
          if (ts.isArrowFunction(parent) || ts.isFunctionExpression(parent) || ts.isFunctionDeclaration(parent)) {
            invalid.push(node.getText(file));
            break;
          }
          parent = parent.parent;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(component.body);
  assert.deepEqual(invalid, [], 'Hook 必须在组件顶层调用，不能随数组查找次数而变化');
});
