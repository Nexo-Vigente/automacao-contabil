'use client';

import { useEffect, useMemo, useState } from 'react';
import { getApiUrl } from '@/utils/apiUrl';

const GRUPOS = [
  { chave: 'cita', rotulo: 'Este artigo cita', curto: 'Cita' },
  { chave: 'citado_por', rotulo: 'Artigos que citam este', curto: 'Citado por' },
  { chave: 'regulacao_alteracao', rotulo: 'Regulamentações e alterações', curto: 'Regulamentação' },
  { chave: 'mesmo_tema', rotulo: 'Mesmo tema — relação provável', curto: 'Mesmo tema' },
  { chave: 'revisadas', rotulo: 'Conexões juridicamente revisadas', curto: 'Revisadas' },
];

const ROTULOS_TIPO = {
  citacao_expressa: 'Citação expressa',
  citado_por: 'Citação inversa',
  regulamenta: 'Regulamenta',
  altera: 'Altera',
  alterado_por: 'Alterado por',
  anexo: 'Anexo citado',
  relacao_tematica_provavel: 'Relação provável',
  fundamenta: 'Fundamenta',
  define: 'Define',
  remete: 'Remete',
  restringe: 'Restringe',
  exige_comprovacao: 'Exige comprovação',
  interpreta: 'Interpreta',
};

function AnexoRelacionado({ conteudo }) {
  const { anexo } = conteudo;

  return (
    <section className="llei-conexao__anexo" aria-label={`${anexo.rotulo} completo`}>
      <header className="llei-conexao__anexo-head">
        <span>Texto integral do anexo</span>
        <strong>{anexo.rotulo}</strong>
        <p>{anexo.titulo}</p>
      </header>

      {(anexo.itens || []).length > 0 ? (
        <div className="llei-conexao__anexo-lista">
          {anexo.itens.map((item) => (
            <p className="llei-conexao__anexo-item" key={item.numero}>
              <strong>{item.numero}.</strong>
              <span>{item.descricao}</span>
              {item.classificacao && <code>NBS {item.classificacao}</code>}
            </p>
          ))}
        </div>
      ) : (
        <pre className="llei-conexao__anexo-texto">{anexo.texto}</pre>
      )}

    </section>
  );
}

function ArtigoRelacionado({ relacao }) {
  const conteudo = relacao.conteudo;
  const destaques = new Set(relacao.destaqueBlocos || []);

  if (conteudo?.anexo) return <AnexoRelacionado conteudo={conteudo} />;

  if (!conteudo?.artigo) {
    return (
      <p className="llei-conexao__indisponivel">
        {relacao.alvo?.motivoIndisponivel || 'O texto relacionado ainda não está disponível na base local.'}
      </p>
    );
  }

  return (
    <div className="llei-conexao__artigo-completo">
      <div className="llei-conexao__artigo-head">
        <span>{conteudo.lei?.titulo}</span>
        <strong>{conteudo.artigo.rotulo}</strong>
      </div>
      <div className="llei-conexao__artigo-corpo">
        {(conteudo.artigo.blocos || []).map((bloco, indice) => (
          <p
            key={`${bloco.marcador || bloco.tipo}-${indice}`}
            className={`llei-conexao__bloco${destaques.has(indice) ? ' llei-conexao__bloco--destaque' : ''}`}
          >
            {bloco.marcador && <strong>{bloco.marcador}</strong>}
            <span>{bloco.texto}</span>
            {(bloco.notas || []).map((nota, notaIndice) => (
              <small key={`${nota}-${notaIndice}`}>{nota}</small>
            ))}
          </p>
        ))}
      </div>
    </div>
  );
}

function Relacao({ relacao }) {
  const [detalhe, setDetalhe] = useState(relacao.conteudo ? relacao : null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const completa = detalhe || relacao;
  const tipo = ROTULOS_TIPO[completa.tipo] || String(completa.tipo || '').replaceAll('_', ' ');
  const externa = completa.alvo?.href && !String(completa.alvo.href).startsWith('/');

  async function carregarDetalhe() {
    if (detalhe || carregando || !relacao.detalheUrl) return;
    setCarregando(true);
    setErro('');
    try {
      const resposta = await fetch(getApiUrl(relacao.detalheUrl), { cache: 'no-store' });
      const json = await resposta.json().catch(() => ({}));
      if (!resposta.ok || !json.relacao) throw new Error(json.error || 'Não foi possível abrir esta conexão.');
      setDetalhe(json.relacao);
    } catch (falha) {
      setErro(falha.message || 'Não foi possível abrir esta conexão.');
    } finally {
      setCarregando(false);
    }
  }

  return (
    <details
      className={`llei-conexao llei-conexao--${relacao.grupo}`}
      onToggle={(evento) => {
        if (evento.currentTarget.open) carregarDetalhe();
      }}
    >
      <summary className="llei-conexao__summary">
        <span className="llei-conexao__tipo">{tipo}</span>
        <strong>{relacao.titulo}</strong>
        {relacao.confianca === 'provavel' && <span className="llei-conexao__confianca">provável</span>}
      </summary>

      <div className="llei-conexao__conteudo">
        {completa.evidencia?.trecho && (
          <div className="llei-conexao__evidencia">
            <span>Trecho que criou a conexão</span>
            <p>{completa.evidencia.blocoCompleto || completa.evidencia.trecho}</p>
          </div>
        )}

        {(completa.evidencias || []).slice(1).map((evidencia, indice) => (
          <div className="llei-conexao__evidencia" key={`${evidencia.blocoIndice}-${indice}`}>
            <span>Outra menção ao mesmo anexo</span>
            <p>{evidencia.blocoCompleto || evidencia.trecho}</p>
          </div>
        ))}

        {completa.ligacao && (
          <p className="llei-conexao__ligacao"><strong>Como se conecta:</strong> {completa.ligacao}</p>
        )}

        {carregando && <p className="llei-conexao__indisponivel">Carregando o artigo relacionado…</p>}
        {erro && <p className="llei-conexao__indisponivel">{erro}</p>}
        {!carregando && !erro && <ArtigoRelacionado relacao={completa} />}

        <div className="llei-conexao__acoes">
          {completa.alvo?.href && (
            <a
              href={completa.alvo.href}
              target={externa ? '_blank' : undefined}
              rel={externa ? 'noreferrer' : undefined}
            >
              {externa ? 'Conferir na fonte oficial ↗' : completa.tipo === 'anexo' ? 'Abrir o anexo isoladamente →' : 'Abrir este artigo →'}
            </a>
          )}
          {completa.tipo === 'anexo' && completa.conteudo?.lei?.url && (
            <a href={completa.conteudo.lei.url} target="_blank" rel="noreferrer">
              Conferir na fonte oficial ↗
            </a>
          )}
          {(completa.fontes || []).slice(1).map((fonte) => (
            <a key={fonte.url} href={fonte.url} target="_blank" rel="noreferrer">
              {fonte.rotulo} ↗
            </a>
          ))}
        </div>
      </div>
    </details>
  );
}

export default function ContinuarEstudo({ conexoes, estudo }) {
  const dados = conexoes || (estudo?.vinculos?.length ? {
    status: 'aquecendo',
    contadores: { revisadas: estudo.vinculos.length },
    grupos: { revisadas: [] },
  } : null);

  const disponiveis = useMemo(() => GRUPOS.filter((grupo) => {
    const quantidade = dados?.contadores?.[grupo.chave] ?? dados?.grupos?.[grupo.chave]?.length ?? 0;
    return quantidade > 0;
  }), [dados]);
  const [grupoAtivo, setGrupoAtivo] = useState('cita');

  useEffect(() => {
    if (!disponiveis.some((grupo) => grupo.chave === grupoAtivo)) {
      setGrupoAtivo(disponiveis[0]?.chave || 'cita');
    }
  }, [disponiveis, grupoAtivo]);

  if (!dados) return null;

  const grupo = GRUPOS.find((item) => item.chave === grupoAtivo) || disponiveis[0];
  const relacoes = grupo ? dados.grupos?.[grupo.chave] || [] : [];
  const aquecendo = dados.status === 'aquecendo' || dados.status === 'frio' || dados.status === 'atualizando';
  const total = Object.values(dados.contadores || {}).reduce((soma, valor) => soma + Number(valor || 0), 0);

  if (!total && !aquecendo) return null;

  return (
    <section className="llei-continuar" aria-labelledby="llei-continuar-titulo">
      <header className="llei-continuar__head">
        <span className="llei-ficha__label">Grafo jurídico da base</span>
        <h2 id="llei-continuar-titulo" className="llei-continuar__titulo">Continuar a leitura</h2>
        <p className="llei-continuar__escopo">
          Citações literais são confirmadas pelo texto; semelhanças de tema aparecem sempre como prováveis.
        </p>
      </header>

      {disponiveis.length > 0 && (
        <div className="llei-conexoes__tabs" role="tablist" aria-label="Tipos de conexão jurídica">
          {disponiveis.map((item) => {
            const quantidade = dados.contadores?.[item.chave] ?? dados.grupos?.[item.chave]?.length ?? 0;
            const ativa = item.chave === grupoAtivo;
            return (
              <button
                key={item.chave}
                type="button"
                role="tab"
                aria-selected={ativa}
                className={`llei-conexoes__tab${ativa ? ' llei-conexoes__tab--on' : ''}`}
                onClick={() => setGrupoAtivo(item.chave)}
              >
                {item.curto} <span>{quantidade}</span>
              </button>
            );
          })}
        </div>
      )}

      {aquecendo && (
        <p className="llei-conexoes__status">
          {dados.status === 'atualizando'
            ? 'A base jurídica mudou; o índice está sendo atualizado sem interromper a leitura.'
            : 'As normas estão sendo cruzadas em segundo plano. As conexões aparecem assim que o índice fica pronto.'}
        </p>
      )}

      {grupo && relacoes.length > 0 && (
        <div key={grupo.chave} className="llei-conexoes__grupo" role="tabpanel">
          <h3>{grupo.rotulo}</h3>
          {relacoes.map((relacao) => (
            <Relacao key={relacao.id} relacao={relacao} />
          ))}
        </div>
      )}

      <p className="llei-continuar__rodape">
        Índice automático versionado · relações prováveis não equivalem a remissão legal.
      </p>
    </section>
  );
}
