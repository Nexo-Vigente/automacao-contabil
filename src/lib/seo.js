// Metadata da Nexo Automação Contábil. A URL pública só entra se NEXT_PUBLIC_SITE_URL estiver preenchida.

export const seoConfig = {
  siteName: 'Nexo Automação Contábil',
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || '',
  description: 'Serviços e ferramentas de automação contábil para escritórios, com recursos públicos e módulos contratados por escopo.',
  keywords: [
    // Principais
    'contabilidade',
    'contabilidade online',
    'inteligência artificial contábil',
    'IA contábil',
    'gestão contábil',
    
    // CNAEs
    'consulta CNAE',
    'CNAE Simples Nacional',
    'classificação de atividades econômicas',
    'CNAE permitido Simples Nacional',
    'Fator R Simples Nacional',
    
    // Obrigações
    'agenda tributária',
    'obrigações fiscais',
    'calendário contábil',
    'prazos tributários',
    'DCTFWeb',
    'IRPJ',
    'CSLL',
    'PIS',
    'COFINS',
    'DARF',
    'EFD',
    
    // Tecnologia
    'contador virtual',
    'assistente contábil IA',
    'automação contábil',
    'chatbot contábil',
    
    // Localização
    'contabilidade brasil',
    'Simples Nacional',
    'Lucro Presumido',
    'Lucro Real',
    'MEI',
  ],
  author: 'Nexo Automação Contábil',
  locale: 'pt_BR',
  type: 'website',
};

export const pages = {
  home: {
    title: 'Nexo Automação Contábil',
    description: 'Ferramentas públicas e serviços contratados de automação contábil para escritórios de contabilidade.',
    path: '/',
  },
  
  cnae: {
    title: 'Consulta CNAE - Simples Nacional, Fator R e Classificação Completa',
    description: 'Sistema completo de consulta CNAE com análise de Simples Nacional, Fator R, anexos e tributação. Mais de 1.000 CNAEs catalogados com informações oficiais do IBGE.',
    path: '/cnae',
  },
  
  agenda: {
    title: 'Agenda Tributária - Calendário de Obrigações Fiscais e Prazos',
    description: 'Acompanhe todas as obrigações tributárias federais, estaduais e municipais. Calendário atualizado com DCTFWeb, IRPJ, CSLL, PIS, COFINS e mais.',
    path: '/agenda',
  },
  
  chat: {
    title: 'Consultor IA - Automação Contábil',
    description: 'Converse com inteligência artificial especializada em contabilidade brasileira. Tire dúvidas sobre tributação, obrigações, CNAEs e muito mais.',
    path: '/chat',
  },
  
  empresas: {
    title: 'Gestão de Empresas - Cadastro e Controle de CNPJs',
    description: 'Gerencie todas as empresas dos seus clientes em um só lugar. Consulta automática de dados pela Receita Federal e controle completo de informações.',
    path: '/empresas',
  },
  
  termos: {
    title: 'Termos de Uso - Nexo Automação Contábil',
    description: 'Termos dos serviços de automação contábil da Nexo Automação Contábil.',
    path: '/termos',
  },
  
  privacidade: {
    title: 'Política de Privacidade - Nexo Automação Contábil',
    description: 'Como a Nexo Automação Contábil trata dados pessoais nos serviços de automação contábil.',
    path: '/privacidade',
  },
  
  suporte: {
    title: 'Suporte - Nexo Automação Contábil',
    description: 'Canal de suporte dos serviços de automação contábil da Nexo Automação Contábil.',
    path: '/suporte',
  },
  
  exclusaodecontas: {
    title: 'Exclusão de Conta - Nexo Automação Contábil',
    description: 'Como excluir a conta de acesso e solicitar direitos relacionados a dados pessoais nos serviços de automação contábil.',
    path: '/exclusaodecontas',
  },
};

export function generateMetadata(page) {
  const pageConfig = pages[page] || pages.home;
  
  return {
    title: pageConfig.title,
    description: pageConfig.description,
    keywords: seoConfig.keywords.join(', '),
    authors: [{ name: seoConfig.author }],
    creator: seoConfig.author,
    publisher: seoConfig.author,
    
    // Open Graph (Facebook, LinkedIn)
    openGraph: {
      title: pageConfig.title,
      description: pageConfig.description,
      url: `${seoConfig.siteUrl}${pageConfig.path}`,
      siteName: seoConfig.siteName,
      locale: seoConfig.locale,
      type: seoConfig.type,
      images: [
        {
          url: `${seoConfig.siteUrl}/og-image.png`,
          width: 1200,
          height: 630,
          alt: seoConfig.siteName,
        },
      ],
    },
    
    // Twitter Cards
    twitter: {
      card: 'summary_large_image',
      title: pageConfig.title,
      description: pageConfig.description,
      images: [`${seoConfig.siteUrl}/og-image.png`],
    },
    
    // Robots
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-video-preview': -1,
        'max-image-preview': 'large',
        'max-snippet': -1,
      },
    },
    
    // Alternates
    alternates: {
      canonical: `${seoConfig.siteUrl}${pageConfig.path}`,
    },
  };
}

// Schema.org JSON-LD para dados estruturados
export function generateJsonLd(page) {
  const pageConfig = pages[page] || pages.home;
  
  const baseSchema = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: seoConfig.siteName,
    description: seoConfig.description,
    url: seoConfig.siteUrl,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'BRL',
    },
    author: {
      '@type': 'Organization',
      name: seoConfig.author,
    },
  };
  
  // Schema específico para página de CNAEs
  if (page === 'cnae') {
    return {
      ...baseSchema,
      '@type': 'WebPage',
      name: pageConfig.title,
      description: pageConfig.description,
      mainEntity: {
        '@type': 'SearchAction',
        target: `${seoConfig.siteUrl}/cnae?q={search_term}`,
        'query-input': 'required name=search_term',
      },
    };
  }
  
  // Schema específico para chat IA
  if (page === 'chat') {
    return {
      ...baseSchema,
      '@type': 'SoftwareApplication',
      name: 'Consultor IA para automação contábil',
      applicationCategory: 'ChatApplication',
      description: pageConfig.description,
    };
  }
  
  return baseSchema;
}
