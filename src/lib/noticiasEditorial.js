export const NOTICIAS_IMAGENS = [
  { id: 'governo-01', arquivo: '/noticias/editorial/governo-01.webp', temas: ['leis', 'geral'], palavras: ['governo', 'congresso', 'política pública'], origem: 'https://images.unsplash.com/photo-1529107386315-e1a2ed48a620', licenca: 'Unsplash License' },
  { id: 'legislacao-01', arquivo: '/noticias/editorial/legislacao-01.webp', temas: ['leis', 'reforma'], palavras: ['lei', 'justiça', 'regulamentação'], origem: 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f', licenca: 'Unsplash License' },
  { id: 'documentos-01', arquivo: '/noticias/editorial/documentos-01.webp', temas: ['reforma', 'declaracoes', 'leis'], palavras: ['documentos', 'norma', 'declaração'], origem: 'https://images.unsplash.com/photo-1450101499163-c8848c66ca85', licenca: 'Unsplash License' },
  { id: 'contabilidade-01', arquivo: '/noticias/editorial/contabilidade-01.webp', temas: ['simples', 'declaracoes', 'geral'], palavras: ['contabilidade', 'cálculo', 'tributos'], origem: 'https://images.unsplash.com/photo-1554224155-6726b3ff858f', licenca: 'Unsplash License' },
  { id: 'empresas-01', arquivo: '/noticias/editorial/empresas-01.webp', temas: ['simples', 'geral'], palavras: ['empresa', 'empreendedor', 'equipe'], origem: 'https://images.unsplash.com/photo-1556761175-b413da4baf72', licenca: 'Unsplash License' },
  { id: 'economia-01', arquivo: '/noticias/editorial/economia-01.webp', temas: ['geral', 'declaracoes', 'simples'], palavras: ['economia', 'finanças', 'indicadores'], origem: 'https://images.unsplash.com/photo-1554224154-26032ffc0d07', licenca: 'Unsplash License' },
];

function hashNoticia(noticia) {
  return String(noticia?.id || noticia?.titulo || '').split('').reduce((soma, letra) => soma + letra.charCodeAt(0), 0);
}

export function capaEditorial(noticia) {
  const candidatas = NOTICIAS_IMAGENS.filter((imagem) => imagem.temas.includes(noticia?.tema || 'geral'));
  const banco = candidatas.length ? candidatas : NOTICIAS_IMAGENS;
  return banco[hashNoticia(noticia) % banco.length].arquivo;
}
