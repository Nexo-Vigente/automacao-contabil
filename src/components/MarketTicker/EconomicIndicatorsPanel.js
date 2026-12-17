'use client';

import { useEffect, useState } from 'react';
import { getApiHeaders, getApiUrl } from '@/utils/apiUrl';
import { capaEditorial } from '@/lib/noticiasEditorial';
import './EconomicIndicatorsPanel.css';

const GRUPOS = [
  ['inflacao', 'Inflação'],
  ['juros', 'Juros'],
  ['cambio', 'Câmbio PTAX'],
  ['credito', 'Crédito PJ'],
  ['atividade', 'Atividade e reservas'],
  ['expectativas', 'Expectativas Focus'],
];

function formatarNumero(item) {
  const opcoes = {
    minimumFractionDigits: item.unidade === 'BRL' ? 4 : 2,
    maximumFractionDigits: item.unidade === 'BRL' ? 4 : 2,
  };
  const numero = Number(item.valor).toLocaleString('pt-BR', opcoes);
  if (item.unidade === 'BRL') return `R$ ${numero}`;
  if (item.unidade === 'pontos') return numero;
  if (item.unidade === 'US$ milhões') return `US$ ${Number(item.valor).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mi`;
  if (item.unidade === '% a.a.') return `${numero}%`;
  return `${numero}${item.unidade || '%'}`;
}

function formatarReferencia(referencia) {
  if (!referencia) return 'referência indisponível';
  if (/^\d{2}\/\d{4}$/.test(referencia)) return `ref. ${referencia}`;
  const match = referencia.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `ref. ${match[3]}/${match[2]}/${match[1]}` : `ref. ${referencia}`;
}

function Sparkline({ valores = [] }) {
  const pontos = valores.map(Number).filter(Number.isFinite);
  if (pontos.length < 2) return <span className="economic-card__spark-placeholder" aria-hidden="true">—</span>;
  const minimo = Math.min(...pontos);
  const maximo = Math.max(...pontos);
  const faixa = maximo - minimo;
  const tendencia = pontos.at(-1) > pontos[0] ? 'alta' : pontos.at(-1) < pontos[0] ? 'baixa' : 'estavel';
  const path = pontos.map((valor, indice) => {
    const x = (indice / (pontos.length - 1)) * 40;
    const y = faixa ? 17 - ((valor - minimo) / faixa) * 14 : 10;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const ultimo = path.split(' ').at(-1).split(',');
  return (
    <svg className={`economic-card__spark economic-card__spark--${tendencia}`} viewBox="0 0 40 20" role="img" aria-label={`Evolução recente: ${tendencia}`}>
      <polyline points={path} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <circle cx={ultimo[0]} cy={ultimo[1]} r="1.8" fill="currentColor" />
    </svg>
  );
}

function dataNoticia(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
}

function resumoNoticia(texto) {
  return String(texto || '').replace(/^[A-ZÀ-Ü\s/&-]{3,}\s+\d{2}\/\d{2}\/\d{4}\s*-\s*/, '').trim();
}

function NewsImage({ noticia }) {
  const [fallback, setFallback] = useState(false);
  const src = !fallback && noticia.imagem ? noticia.imagem : capaEditorial(noticia);
  return <img src={src} alt="" onError={() => setFallback(true)} />;
}

function LatestNewsPane({ noticias }) {
  return (
    <section className="economic-panel__news-pane ui-scroll-y" aria-label="Últimas notícias">
      <div className="economic-news__head">
        <div className="eh-hub-aside__label">Últimas notícias</div>
        <span>Radar Contábil</span>
      </div>
      {noticias.length ? noticias.map((noticia) => (
        <a href={noticia.link} target="_blank" rel="noreferrer" className="economic-news__item" key={noticia.id}>
          <NewsImage noticia={noticia} />
          <span className="economic-news__copy">
            <small>{noticia.rotulo}{noticia.estagio ? ` · ${noticia.estagio}` : ''}</small>
            <b>{noticia.titulo}</b>
            <span>{resumoNoticia(noticia.resumo)}</span>
            <em>{noticia.fonte} · publicado em {dataNoticia(noticia.data_publicacao)}</em>
          </span>
        </a>
      )) : <p className="eh-hub-aside__vazio">Carregando notícias recentes…</p>}
    </section>
  );
}

export default function EconomicIndicatorsPanel() {
  const [payload, setPayload] = useState(null);
  const [noticias, setNoticias] = useState([]);

  useEffect(() => {
    let ativo = true;
    fetch(getApiUrl('/api/noticias/indicadores-economicos'), { headers: getApiHeaders() })
      .then((resposta) => {
        if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
        return resposta.json();
      })
      .then((dados) => { if (ativo) setPayload(dados); })
      .catch(() => { /* painel informativo não bloqueia o Hub */ });
    const editorias = [
      { tema: 'leis', rotulo: 'Último PL', limit: 20, selecionar: (itens) => itens.find((item) => /^(PL|PLP|PEC)\s+\d+/i.test(item.titulo)) || itens.find((item) => item.estagio) },
      { tema: 'reforma', rotulo: 'Reforma', limit: 1 },
      { tema: 'geral', rotulo: 'Geral', limit: 1 },
    ];
    Promise.allSettled(editorias.map(async ({ tema, rotulo, limit, selecionar }) => {
      const resposta = await fetch(getApiUrl(`/api/noticias?limit=${limit}&tema=${tema}`), { headers: getApiHeaders() });
      if (!resposta.ok) throw new Error('notícias indisponíveis');
      const dados = await resposta.json();
      const noticia = selecionar ? selecionar(dados.noticias || []) : dados.noticias?.[0];
      return noticia ? { ...noticia, rotulo } : null;
    }))
      .then((resultados) => {
        const selecionadas = resultados.filter((item) => item.status === 'fulfilled' && item.value).map((item) => item.value);
        if (ativo) setNoticias(selecionadas);
      })
      .catch(() => { /* notícias são informativas e não bloqueiam o Hub */ });
    return () => { ativo = false; };
  }, []);

  if (!payload?.grupos) {
    return (
      <section className="economic-panel">
        <LatestNewsPane noticias={noticias} />
        <div className="economic-panel__divider" aria-hidden="true" />
        <div className="economic-panel__data-pane ui-scroll-y">
          <div className="economic-card economic-card--loading">
            <div className="eh-hub-aside__label">Indicadores econômicos</div>
            <p className="eh-hub-aside__vazio">Carregando dados do Banco Central…</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="economic-panel" aria-label="Indicadores econômicos do Banco Central">
      <LatestNewsPane noticias={noticias} />
      <div className="economic-panel__divider" aria-hidden="true" />
      <section className="economic-panel__data-pane ui-scroll-y" aria-label="Dados econômicos">
        {GRUPOS.map(([chave, titulo]) => {
          const itens = payload.grupos[chave] || [];
          if (!itens.length) return null;
          return (
            <div className="economic-card" key={chave}>
              <div className="eh-hub-aside__label">{titulo}</div>
              {itens.map((item) => (
                <div className="economic-card__item" key={item.id}>
                  <div className="economic-card__identidade">
                    <span>{item.label}</span>
                    <small>
                      {formatarReferencia(item.referencia)}
                      {item.amostra ? ` · mediana de ${item.amostra} instituições` : ''}
                      {item.respondentes ? ` · ${item.respondentes} respondentes` : ''}
                    </small>
                  </div>
                  <Sparkline valores={item.historico} />
                  <b>{formatarNumero(item)}</b>
                </div>
              ))}
            </div>
          );
        })}
        <p className="economic-panel__fonte">
          Fonte: Banco Central do Brasil · último dado publicado{payload.stale ? ' · atualização em processamento' : ''}
        </p>
      </section>
    </section>
  );
}
