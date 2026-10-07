import globals from 'globals';
import tseslint from 'typescript-eslint';

import base from './index.js';

/**
 * The shared config, plus what changes when the code runs in a browser.
 *
 * React rules are deliberately not pulled in here: both dashboards are typed
 * end to end and rendered mostly on the server, so the hook-order and
 * prop-types plugins would add a dependency for warnings the type checker
 * already gives us.
 */
export default tseslint.config(...base, {
  files: ['**/*.ts', '**/*.tsx'],
  languageOptions: {
    globals: { ...globals.browser, ...globals.node },
  },
  rules: {
    // A dashboard renders numbers people act on. Reaching for the API's address
    // from the browser is the mistake this forbids: every call goes through the
    // Next server so the token never reaches client JavaScript.
    'no-restricted-globals': [
      'error',
      { name: 'localStorage', message: 'Session state belongs in an httpOnly cookie.' },
      { name: 'sessionStorage', message: 'Session state belongs in an httpOnly cookie.' },
    ],
  },
});
