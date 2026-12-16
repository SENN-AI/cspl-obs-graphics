import ts from 'typescript-eslint'
export default [
  {
    files: ['**/*.{ts,tsx,mjs}', 'senn.js'],
    languageOptions: { parser: ts.parser, ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      'no-debugger': 'error',
      'no-alert': 'error',
      'no-restricted-properties': [
        'error',
        ...['showMessageBox', 'showMessageBoxSync', 'showErrorBox'].map((property) => ({
          object: 'dialog',
          property,
        })),
      ],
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
