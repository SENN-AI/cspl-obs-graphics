import ts from 'typescript-eslint'
export default [
  {
    files: ['**/*.{ts,tsx,mjs}'],
    languageOptions: { parser: ts.parser, ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      'no-debugger': 'error',
      'no-constant-condition': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-dupe-keys': 'error',
      'no-fallthrough': 'error',
      'no-async-promise-executor': 'error',
      'no-eval': 'error',
      'no-throw-literal': 'error',
    },
  },
]
