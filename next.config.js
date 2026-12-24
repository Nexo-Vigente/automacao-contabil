/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // Versão mostrada no rodapé: vem do package.json
  env: { NEXT_PUBLIC_VERSAO_SISTEMA: require('./package.json').version },

  async redirects() {
    return [
      {
        source: '/leis-imobiliarias',
        destination: '/consultor',
        permanent: true,
      },
      {
        source: '/chat',
        destination: '/consultor',
        permanent: false,
      },
      {
        source: '/assistente-leis',
        destination: '/consultor',
        permanent: false,
      },
    ];
  },

  // Servidor Node (não Edge) para usar pg, pdf-parse, Ollama
  serverExternalPackages: ['pg', 'pgvector', 'pdf-parse', 'adm-zip'],
  
  // ═══════════════════════════════════════════════════════════════
  // OTIMIZAÇÕES DE PRODUÇÃO
  // ═══════════════════════════════════════════════════════════════
  
  // Output standalone para produção (reduz tamanho)
  output: 'standalone',
  
  // Comprimir assets
  compress: true,
  
  // Reduzir processamento de imagens
  images: {
    unoptimized: true,
  },
  
  // Desabilitar source maps em produção (economiza espaço)
  productionBrowserSourceMaps: false,
  
  // Turbopack (Next.js 16+)
  turbopack: {},
  
  // Webpack otimizado (fallback para builds)
  webpack: (config, { dev, isServer }) => {
    if (dev) {
      // Reduzir uso de memória em desenvolvimento
      config.optimization = {
        ...config.optimization,
        splitChunks: false,
        minimize: false,
      };
      
      config.cache = {
        type: 'memory',
        maxGenerations: 1,
      };
    }
    
    return config;
  },
};

module.exports = nextConfig;
