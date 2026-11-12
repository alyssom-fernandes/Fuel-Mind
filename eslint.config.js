// ESLint (configuração "flat"). Regras recomendadas, sem formatação.
// O app não tem bundler: src/ são scripts clássicos que compartilham o escopo global do navegador.
const js = require('@eslint/js')
const globals = require('globals')

module.exports = [
  { ignores: ['node_modules/', 'coverage/', '.firebase/', 'assets/'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: { ...globals.browser },
    },
  },
  {
    files: ['src/core/firebase.js'],
    languageOptions: { sourceType: 'module' },
  },
  {
    files: ['tests/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },
  {
    // src/ são scripts clássicos que compartilham o escopo global (index.html os carrega em ordem), e os
    // testes carregam esses arquivos com vm: o que um arquivo usa costuma ser declarado em outro, então
    // no-undef não consegue conferir e fica desligado. Declarações de topo dos scripts (vars: local) não
    // são cobradas por não-uso, pois outros arquivos as usam.
    rules: {
      "no-undef": "off",
      // catch vazio é intencional aqui (localStorage/JSON que podem falhar sem importar)
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-unused-vars": ["error", { vars: "local", ignoreRestSiblings: true, argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
    },
  },
]
