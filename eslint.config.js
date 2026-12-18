import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // Revisión de arquitectura A5: nada de HTML armado con texto (XSS de la admin hacia el dueño)
      'no-restricted-properties': ['error',
        { property: 'innerHTML', message: 'Prohibido: usa textContent o createElement (A5).' },
        { property: 'outerHTML', message: 'Prohibido: usa textContent o createElement (A5).' },
        { property: 'insertAdjacentHTML', message: 'Prohibido: usa createElement (A5).' },
      ],
      'no-restricted-syntax': ['error',
        { selector: "CallExpression[callee.property.name='write'][callee.object.name='document']", message: 'Prohibido document.write (A5).' },
      ],
      'no-alert': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
);
