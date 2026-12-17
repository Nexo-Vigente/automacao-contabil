'use client';

import { useEffect, useMemo, useState } from 'react';
import { IconeFechar, IconeFerramenta } from './icones';

/**
 * Painel "Dados": a conferência do que o Consultor consultou. Abre só quando o
 * usuário pede (botão "Ver" de uma fonte ou "Dados" no topo). O texto devolvido
 * pelas consultas é organizado em ficha: título, seções, campos, listas e linhas
 * de empresa — sem as marcações internas que servem só à IA.
 */

function titulo(ev) {
  if (ev.nome === 'faturamento') return 'Faturamento';
  if (ev.nome === 'dados_empresa') return 'Cadastro da empresa';
  if (ev.nome === 'listar_empresas') return 'Carteira de empresas';
  return 'Dados';
}

function alvo(ev) {
  if (ev?.input?.empresa) {
    const c = String(ev.input.competencia || '').match(/^(\d{4})(\d{2})$/);
    return [ev.input.empresa, c ? `${c[2]}/${c[1]}` : ev.input.competencia].filter(Boolean).join(' · ');
  }
  if (ev?.input?.busca) return `Filtro: ${ev.input.busca}`;
  if (ev?.nome === 'listar_empresas') return 'Todas as empresas';
  return 'Consulta';
}

/** Linhas que são recado para a IA, não para o contador. */
function linhaInterna(l) {
  return /^\[ref/i.test(l)
    || /^INSTRU[ÇC][ÃA]O:/i.test(l)
    || /^Filtro: nenhum$/i.test(l)
    || /^Há mais resultados/i.test(l);
}

function limparRef(l) {
  return l.replace(/\[ref[^\]]*\]\s*/gi, '').trim();
}

/** Texto da consulta → blocos para exibir. */
function estruturar(texto) {
  const blocos = [];
  const linhas = String(texto || '').split('\n');
  for (const bruta of linhas) {
    if (!bruta.trim()) continue;
    const item = bruta.match(/^\s+[·•-]\s+(.*)$/);
    const l = limparRef(bruta);
    if (!l || linhaInterna(l)) continue;

    let m;
    if ((m = l.match(/^===\s*(.+?)\s*===$/))) { blocos.push({ tipo: 'titulo', texto: m[1] }); continue; }
    if ((m = l.match(/^—\s*(.+?)\s*—$/))) { blocos.push({ tipo: 'secao', texto: m[1] }); continue; }
    if (/^— /.test(l)) { blocos.push({ tipo: 'secao', texto: l.replace(/^—\s*/, '') }); continue; }
    if ((m = l.match(/^Carteira fiscal · (\d+) resultado\(s\) de (\d+) empresa\(s\)/))) {
      const [, achadas, total] = m;
      blocos.push({
        tipo: 'resumo',
        texto: achadas === total
          ? `${total} ${Number(total) === 1 ? 'empresa' : 'empresas'} na carteira`
          : `${achadas} de ${total} empresas`,
      });
      continue;
    }
    if (item) { blocos.push({ tipo: 'item', texto: limparRef(item[1]) }); continue; }
    if ((m = l.match(/^([^:·()]{2,40}):\s*(.*)$/)) && !/^https?/i.test(l)) {
      // "CNAEs secundários:" sem valor abre a lista que vem a seguir.
      if (!m[2].trim()) { blocos.push({ tipo: 'secao', texto: m[1].trim() }); continue; }
      blocos.push({ tipo: 'campo', chave: m[1].trim(), valor: m[2].trim() });
      continue;
    }
    if (l.includes(' · ')) {
      const partes = l.split(' · ').map((p) => p.trim()).filter(Boolean);
      const [principal, ...resto] = partes;
      const nome = principal.match(/^(.*?)\s*\(razão:\s*(.*)\)$/);
      blocos.push({
        tipo: 'linha',
        principal: nome ? nome[1] : principal,
        secundario: nome ? nome[2] : '',
        etiquetas: resto,
      });
      continue;
    }
    blocos.push({ tipo: 'texto', texto: l });
  }
  return blocos;
}

function Valor({ texto }) {
  const partes = String(texto).split(/(R\$\s*[\d.]+(?:,\d{2})?)/g);
  return partes.map((p, i) => (/^R\$/.test(p) ? <b key={i} className="cons-dados__dinheiro">{p}</b> : p));
}

function Blocos({ blocos }) {
  const out = [];
  let campos = [];
  let itens = [];
  const fecharCampos = () => {
    if (!campos.length) return;
    out.push(
      <dl key={`dl-${out.length}`} className="cons-dados__campos">
        {campos.map((c, i) => (
          <div key={i} className="cons-dados__campo">
            <dt>{c.chave}</dt>
            <dd>{c.valor ? <Valor texto={c.valor} /> : '—'}</dd>
          </div>
        ))}
      </dl>,
    );
    campos = [];
  };
  const fecharItens = () => {
    if (!itens.length) return;
    out.push(
      <ul key={`ul-${out.length}`} className="cons-dados__itens">
        {itens.map((t, i) => <li key={i}><Valor texto={t} /></li>)}
      </ul>,
    );
    itens = [];
  };
  const fechar = () => { fecharCampos(); fecharItens(); };

  blocos.forEach((b, i) => {
    if (b.tipo === 'campo') { fecharItens(); campos.push(b); return; }
    if (b.tipo === 'item') { fecharCampos(); itens.push(b.texto); return; }
    fechar();
    if (b.tipo === 'titulo') out.push(<h3 key={i} className="cons-dados__nome">{b.texto}</h3>);
    else if (b.tipo === 'secao') out.push(<h4 key={i} className="cons-dados__secao">{b.texto}</h4>);
    else if (b.tipo === 'resumo') out.push(<p key={i} className="cons-dados__resumo">{b.texto}</p>);
    else if (b.tipo === 'linha') {
      out.push(
        <div key={i} className="cons-dados__linha">
          <strong>{b.principal}</strong>
          {b.secundario && <span className="cons-dados__sub">{b.secundario}</span>}
          {b.etiquetas.length > 0 && (
            <div className="cons-dados__etiquetas">
              {b.etiquetas.map((e, j) => <span key={j}><Valor texto={e} /></span>)}
            </div>
          )}
        </div>,
      );
    } else out.push(<p key={i} className="cons-dados__texto"><Valor texto={b.texto} /></p>);
  });
  fechar();
  return out;
}

export default function DadosPanel({ evidencias = [], foco = null, onFechar }) {
  const [ativa, setAtiva] = useState('');
  const disponiveis = useMemo(() => evidencias.slice(-8).reverse(), [evidencias]);

  useEffect(() => {
    if (foco && disponiveis.some((e) => e.chave === foco)) setAtiva(foco);
    else if (disponiveis[0]?.chave) setAtiva(disponiveis[0].chave);
  }, [foco, disponiveis[0]?.chave]); // eslint-disable-line react-hooks/exhaustive-deps

  const atual = disponiveis.find((e) => e.chave === ativa) || disponiveis[0];
  const blocos = useMemo(() => estruturar(atual?.saida), [atual?.saida]);

  return (
    <aside className="cons-dados" aria-label="Dados consultados">
      <header className="cons-dados__topo">
        <span className="cons-dados__icone"><IconeFerramenta size={17} /></span>
        <div className="cons-dados__titulo">
          <strong>{atual ? titulo(atual) : 'Dados'}</strong>
          <span>{atual ? alvo(atual) : 'Nenhuma consulta ainda'}</span>
        </div>
        <button type="button" className="cons-leis__fechar" onClick={onFechar} aria-label="Fechar painel de dados">
          <IconeFechar />
        </button>
      </header>

      {disponiveis.length > 1 && (
        <nav className="cons-dados__abas" aria-label="Consultas recentes">
          {disponiveis.map((ev) => (
            <button key={ev.chave} type="button" className={ev.chave === atual?.chave ? 'ativo' : ''} onClick={() => setAtiva(ev.chave)}>
              <span>{titulo(ev)}</span><small>{alvo(ev)}</small>
            </button>
          ))}
        </nav>
      )}

      <div className="cons-dados__corpo ui-scroll-y">
        {!atual ? (
          <p className="cons-dados__texto">As consultas que o Consultor fizer aparecem aqui.</p>
        ) : atual.saida == null ? (
          <div className="cons-dados__carregando"><i />{atual.rotulo || 'Consultando dados…'}</div>
        ) : blocos.length ? (
          <div className="cons-dados__ficha"><Blocos blocos={blocos} /></div>
        ) : (
          <p className="cons-dados__texto">Nenhum dado retornado.</p>
        )}
      </div>
    </aside>
  );
}
