/**
 * Gate contra referência solta no front (`no-undef`, e só isso).
 *
 * Motivo: `next build` compila JSX sem resolver identificadores. Um nome que
 * não existe — prop que ficou de fora do destructure, `setX` de um estado
 * removido — passa no build e só estoura no navegador, derrubando a árvore
 * React inteira (tela branca). Aconteceu duas vezes seguidas (`altura` em
 * `BlocoExtrato`, `setModelo` em `RelatoriosPanel`).
 *
 * Não é um lint de estilo: uma regra só, zero opinião sobre formatação, para
 * rodar rápido e nunca dar motivo para alguém pular o gate.
 *
 *   npm run check:undef
 */
const NAVEGADOR = [
  'window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'location',
  'console', 'fetch', 'Response', 'Request', 'Headers', 'AbortController',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
  'Blob', 'File', 'FormData', 'URL', 'URLSearchParams', 'TextDecoder', 'TextEncoder',
  'ReadableStream', 'CustomEvent', 'Event', 'EventSource', 'WebSocket',
  'HTMLElement', 'Image', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver',
  'alert', 'confirm', 'prompt', 'crypto', 'structuredClone', 'process',
  'FileReader', 'DOMParser', 'atob', 'btoa', 'performance', 'Intl', 'CSS',
  'SpeechSynthesisUtterance', 'speechSynthesis', 'matchMedia',
];

export default [
  {
    files: ['**/*.js', '**/*.jsx', '**/*.mjs'],
    // Comentários `eslint-disable` no código apontam para regras de plugins
    // que este gate não carrega (react-hooks), e cada um viraria um erro
    // "rule not found". Como só existe uma regra aqui, ignorar a config
    // inline é mais simples do que carregar plugin que não vamos usar.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: Object.fromEntries(NAVEGADOR.map((g) => [g, 'readonly'])),
    },
    rules: { 'no-undef': 'error' },
  },
];
