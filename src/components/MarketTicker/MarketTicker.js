'use client';

import { useEffect, useState } from 'react';
import { getApiHeaders, getApiUrl } from '@/utils/apiUrl';
import BcbSourceMark from './BcbSourceMark';
import './MarketTicker.css';

const AWESOME_API = 'https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL';
const ROTULOS = { USDBRL: 'DÓLAR', EURBRL: 'EURO', BTCBRL: 'BITCOIN' };

function normalizarAwesome(payload) {
  return Object.entries(ROTULOS)
    .map(([codigo, nome]) => {
      const item = payload?.[codigo];
      if (!item) return null;
      const valor = Number(item.bid);
      const variacao = Number(item.pctChange);
      if (!Number.isFinite(valor)) return null;
      return { codigo, nome, valor, variacao: Number.isFinite(variacao) ? variacao : 0 };
    })
    .filter(Boolean);
}

function formatarValor(item) {
  if (item.valorTexto) return item.valorTexto;
  return item.valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: item.codigo === 'BTCBRL' ? 0 : 4,
  });
}

function formatarIndicador(item) {
  const valor = Number(item.valor);
  if (!Number.isFinite(valor)) return null;
  let valorTexto;
  if (item.unidade === 'BRL') valorTexto = `R$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
  else if (item.unidade === 'US$ milhões') valorTexto = `US$ ${valor.toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mi`;
  else if (item.unidade === 'pontos') valorTexto = valor.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  else valorTexto = `${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${item.unidade || '%'}`;
  const historico = (item.historico || []).map(Number).filter(Number.isFinite);
  const variacao = historico.length > 1 ? historico.at(-1) - historico.at(-2) : null;
  return { codigo: `BCB_${item.id}`, nome: item.label.toUpperCase(), valor, valorTexto, variacao, bcb: true };
}

function indicadoresDoBcb(payload) {
  return Object.values(payload?.grupos || {}).flat().map(formatarIndicador).filter(Boolean);
}

export default function MarketTicker() {
  const [itens, setItens] = useState([]);

  useEffect(() => {
    let ativo = true;

    async function carregar() {
      const headers = getApiHeaders();
      const [mercadoResultado, bcbResultado] = await Promise.allSettled([
        fetch(getApiUrl('/api/noticias/cotacoes'), { headers }).then(async (resposta) => {
          if (!resposta.ok) throw new Error(`backend HTTP ${resposta.status}`);
          const payload = await resposta.json();
          if (!payload?.itens?.length) throw new Error('backend sem cotações');
          return payload.itens;
        }),
        fetch(getApiUrl('/api/noticias/indicadores-economicos'), { headers }).then(async (resposta) => {
          if (!resposta.ok) throw new Error(`BCB HTTP ${resposta.status}`);
          return indicadoresDoBcb(await resposta.json());
        }),
      ]);
      let mercado = mercadoResultado.status === 'fulfilled' ? mercadoResultado.value : [];
      if (!mercado.length) {
        try {
          const resposta = await fetch(AWESOME_API);
          if (!resposta.ok) throw new Error(`provedor HTTP ${resposta.status}`);
          mercado = normalizarAwesome(await resposta.json());
        } catch {
          // Cotação é informativa: falha externa não bloqueia nenhuma tela.
        }
      }
      const bcb = bcbResultado.status === 'fulfilled' ? bcbResultado.value : [];
      if (bcb.length) mercado = mercado.filter((item) => !['USDBRL', 'EURBRL'].includes(item.codigo));
      if (ativo) setItens([...mercado, ...bcb]);
    }

    carregar();
    return () => {
      ativo = false;
    };
  }, []);

  if (!itens.length) return null;
  const faixa = [...itens, ...itens, ...itens];

  return (
    <div className="market-ticker" aria-label="Cotações indicativas">
      <div className="market-ticker__viewport">
        <div className="market-ticker__track">
          {faixa.map((item, indice) => {
            const temVariacao = Number.isFinite(item.variacao);
            const subiu = temVariacao && item.variacao >= 0;
            return (
              <span className="market-ticker__quote" key={`${item.codigo}-${indice}`}>
                <strong>{item.nome}</strong> {formatarValor(item)}{' '}
                {temVariacao && (
                  <em className={subiu ? 'market-ticker__up' : 'market-ticker__down'}>
                    {subiu ? '▲' : '▼'} {Math.abs(item.variacao).toFixed(2)}{item.bcb ? '' : '%'}
                  </em>
                )}
              </span>
            );
          })}
        </div>
      </div>
      <BcbSourceMark />
    </div>
  );
}
