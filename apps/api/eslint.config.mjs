import base from '@jack/eslint-config';

export default [
  ...base,
  {
    files: ['src/**/*.ts'],
    rules: {
      // NestJS decorators legitimately produce classes with no explicit members.
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },
];
