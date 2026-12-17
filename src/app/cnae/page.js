'use client';

import { Suspense, useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import './cnae.css';
import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';
const GRUPOS_CNAE = [
  { id: 'contabilidade', nome: 'Contabilidade e auditoria', teste: /contabil|auditoria contabil/, somenteSecoes: ['M'] },
  { id: 'juridico', nome: 'Advocacia e jurídico', teste: /advocat|juridic|cartorio|justica|propriedade industrial/, somenteSecoes: ['M'] },
  { id: 'odontologia', nome: 'Odontologia', teste: /odont|dentista|protese dentaria/, somenteSecoes: ['Q'] },
  { id: 'saude', nome: 'Saúde', teste: /medic|hospital|clinica|enferm|fisioter|psicolog|fonoaudi|laboratorio|saude/, somenteSecoes: ['Q'] },
  { id: 'tecnologia', nome: 'Tecnologia', teste: /software|programa|informat|dados|internet|web|tecnologia da informacao/, somenteSecoes: ['J', 'M'] },
  { id: 'engenharia', nome: 'Engenharia e arquitetura', teste: /engenhar|arquitet|projeto tecnico|geologia|cartografia/, somenteSecoes: ['M'] },
  { id: 'financeiro', nome: 'Financeiro e seguros', secoes: ['K'] },
  { id: 'imobiliario', nome: 'Imobiliário', secoes: ['L'] },
  { id: 'educacao', nome: 'Educação', secoes: ['P'] },
  { id: 'beleza', nome: 'Beleza e cuidados pessoais', teste: /cabeleire|beleza|estetica|manicure|pedicure|cosmetic/, somenteSecoes: ['S'] },
  { id: 'alimentacao', nome: 'Alimentação e hospedagem', secoes: ['I'] },
  { id: 'comercio', nome: 'Comércio', secoes: ['G'] },
  { id: 'construcao', nome: 'Construção', secoes: ['F'] },
  { id: 'transporte', nome: 'Transporte e logística', secoes: ['H'] },
  { id: 'comunicacao', nome: 'Informação e comunicação', secoes: ['J'] },
  { id: 'profissionais', nome: 'Serviços profissionais e técnicos', secoes: ['M'] },
  { id: 'administrativos', nome: 'Serviços administrativos', secoes: ['N'] },
  { id: 'agro', nome: 'Agropecuária', secoes: ['A'] },
  { id: 'extracao', nome: 'Indústrias extrativas', secoes: ['B'] },
  { id: 'industria', nome: 'Indústrias de transformação', secoes: ['C'] },
  { id: 'infraestrutura', nome: 'Energia, água e resíduos', secoes: ['D', 'E'] },
  { id: 'publico', nome: 'Administração pública', secoes: ['O'] },
  { id: 'entretenimento', nome: 'Artes e entretenimento', secoes: ['R'] },
  { id: 'servicos', nome: 'Outros serviços', secoes: ['S', 'T', 'U'] },
  { id: 'outros', nome: 'Outros' },
];

function normalizarClassificacao(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function classificarCnae(item) {
  const texto = normalizarClassificacao([
    item.subclasse?.descricao,
    item.classe?.descricao,
    item.grupo?.descricao,
  ].filter(Boolean).join(' '));
  const secao = item.secao?.codigo;
  return GRUPOS_CNAE.find((grupo) => grupo.teste?.test(texto)
      && (!grupo.somenteSecoes || grupo.somenteSecoes.includes(secao)))
    || GRUPOS_CNAE.find((grupo) => grupo.secoes?.includes(secao))
    || GRUPOS_CNAE[GRUPOS_CNAE.length - 1];
}

function formatarCodigoCnae(codigo) {
  if (!codigo) return '';
  
  // Formato IBGE oficial CNAE 2.0
  const str = String(codigo);
  
  if (str.length === 7) {
    // Subclasse: 6204000 → 6204-0/00 (formato IBGE oficial)
    return `${str.slice(0, 4)}-${str.slice(4, 5)}/${str.slice(5, 7)}`;
  } else if (str.length === 5) {
    // Classe: 62040 → 62.04-0 (formato IBGE oficial)
    return `${str.slice(0, 2)}.${str.slice(2, 4)}-${str.slice(4)}`;
  } else if (str.length === 3) {
    // Grupo: 620 → 62.0 (formato IBGE oficial)
    return `${str.slice(0, 2)}.${str.slice(2)}`;
  } else if (str.length === 2) {
    // Divisão: 62 (sem formatação)
    return str;
  }
  
  return codigo;
}

function formatarData(valor) {
  if (!valor) return null;
  const [ano, mes, dia] = String(valor).slice(0, 10).split('-');
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : valor;
}

function rotuloRegime(regime) {
  if (regime === 'simples_nacional') return 'Simples Nacional';
  if (regime === 'lucro_presumido_ou_real') return 'Demais regimes';
  return 'Enquadramento previdenciário';
}

function rotuloSituacaoSimples(situacao) {
  if (situacao === 'impeditivo') return 'Atividade impeditiva';
  if (situacao === 'ambiguo') return 'Exige validar o objeto social';
  if (situacao === 'permitido') return 'Sem impedimento pelo CNAE';
  return 'Requer conferência';
}

function rotuloEncargo(encargo, tipo) {
  if (!encargo) return 'Não informado';
  if (encargo.situacao === 'incluida_no_das') return 'CPP incluída no DAS';
  if (encargo.situacao === 'dispensado') return tipo === 'rat' ? 'Sem RAT fora do DAS' : 'Sem recolhimento separado';
  if (encargo.aliquota) return encargo.aliquota;
  return 'Requer conferência';
}

function LinhaParametro({ rotulo, valor }) {
  if (!valor) return null;
  return (
    <div className="cnae-analise__parametro">
      <span>{rotulo}</span>
      <strong>{valor}</strong>
    </div>
  );
}

function AnaliseTributaria({ analise }) {
  if (!analise) {
    return (
      <section className="cnae-analise cnae-analise--sem-ficha" aria-labelledby="cnae-analise-title">
        <div className="cnae-analise__cabecalho">
          <div>
            <span className="cnae-analise__eyebrow">Análise tributária</span>
            <h4 id="cnae-analise-title">Ficha tributária em elaboração</h4>
          </div>
          <span className="cnae-analise__status cnae-analise__status--pendente">Dados oficiais do IBGE</span>
        </div>
        <p className="cnae-analise__aviso">
          Este CNAE ainda não integra o conjunto principal revisado. Consulte a descrição oficial do IBGE e confirme o tratamento pela atividade e pela receita efetivamente praticadas.
        </p>
      </section>
    );
  }

  const lp = analise.lucro_presumido;
  const fundamentos = [...new Set([
    ...(analise.cenarios || []).map((item) => item.fundamento),
    ...(analise.previdencia || []).flatMap((item) => [
      item.cpp?.fundamento,
      item.rat?.fundamento,
      item.terceiros?.fundamento,
      item.codigos?.fundamento_fpas,
    ]),
  ].filter(Boolean))];

  return (
    <section className="cnae-analise" aria-labelledby="cnae-analise-title">
      <div className="cnae-analise__cabecalho">
        <div>
          <span className="cnae-analise__eyebrow">Análise tributária da plataforma</span>
          <h4 id="cnae-analise-title">Ficha organizada para conferência</h4>
          {analise.auditado_em && <small>Revisada em {formatarData(analise.auditado_em)}</small>}
        </div>
        <span className="cnae-analise__status">Ficha revisada</span>
      </div>

      <div className="cnae-analise__resumo">
        <div className="cnae-analise__resumo-item">
          <span>Simples Nacional</span>
          <strong>{rotuloSituacaoSimples(analise.permitido_simples)}</strong>
        </div>
        <div className="cnae-analise__resumo-item">
          <span>Anexo(s) indicativo(s)</span>
          <strong>{analise.anexos?.length ? analise.anexos.map((anexo) => `Anexo ${anexo}`).join(' · ') : 'Confirmar pela receita'}</strong>
        </div>
        <div className="cnae-analise__resumo-item">
          <span>Fator R</span>
          <strong>{analise.fator_r ? 'Aplicável em cenário próprio' : 'Não identificado'}</strong>
        </div>
      </div>

      {!!analise.cenarios?.length && (
        <div className="cnae-analise__bloco">
          <h5>Cenários no Simples Nacional</h5>
          <div className="cnae-analise__cenarios">
            {analise.cenarios.map((cenario, index) => (
              <div className="cnae-analise__cenario" key={`${cenario.anexo}-${index}`}>
                <div>
                  <strong>Anexo {cenario.anexo}</strong>
                  {cenario.fator_r && <span>Fator R</span>}
                </div>
                <p>{cenario.fator_r
                  ? 'O resultado depende do percentual de folha sobre a receita, conforme a regra aplicável.'
                  : 'Cenário sem aplicação do Fator R na ficha revisada.'}</p>
                {cenario.fundamento && <small>{cenario.fundamento}</small>}
              </div>
            ))}
          </div>
        </div>
      )}

      {!!analise.previdencia?.length && (
        <div className="cnae-analise__bloco">
          <h5>Folha e enquadramento previdenciário</h5>
          <div className="cnae-analise__previdencia">
            {analise.previdencia.map((item, index) => (
              <div className="cnae-analise__regime" key={`${item.regime}-${item.anexo || index}-${index}`}>
                <div className="cnae-analise__regime-titulo">
                  <strong>{rotuloRegime(item.regime)}</strong>
                  {item.anexo && <span>Anexo {item.anexo}</span>}
                </div>
                <div className="cnae-analise__parametros">
                  <LinhaParametro rotulo="CPP" valor={rotuloEncargo(item.cpp, 'cpp')} />
                  <LinhaParametro rotulo="RAT" valor={rotuloEncargo(item.rat, 'rat')} />
                  <LinhaParametro rotulo="Terceiros" valor={rotuloEncargo(item.terceiros, 'terceiros')} />
                  <LinhaParametro rotulo="FPAS" valor={item.codigos?.fpas} />
                  <LinhaParametro rotulo="Código folha" valor={item.codigos?.gps_folha} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {lp && (
        <div className="cnae-analise__bloco">
          <h5>Parâmetros registrados — Lucro Presumido</h5>
          <div className="cnae-analise__tributos">
            <div className="cnae-analise__tributo">
              <strong>IRPJ</strong>
              <LinhaParametro rotulo="Presunção até R$ 5 mi" valor={lp.irpj?.presuncao_ate_5mi} />
              <LinhaParametro rotulo="Acima de R$ 5 mi" valor={lp.irpj?.presuncao_excedente_5mi} />
              <LinhaParametro rotulo="Alíquota" valor={lp.irpj?.aliquota} />
              <LinhaParametro rotulo="DARF" valor={lp.irpj?.darf} />
            </div>
            <div className="cnae-analise__tributo">
              <strong>CSLL</strong>
              <LinhaParametro rotulo="Presunção até R$ 5 mi" valor={lp.csll?.presuncao_ate_5mi} />
              <LinhaParametro rotulo="Acima de R$ 5 mi" valor={lp.csll?.presuncao_excedente_5mi} />
              <LinhaParametro rotulo="Alíquota" valor={lp.csll?.aliquota} />
              <LinhaParametro rotulo="DARF" valor={lp.csll?.darf} />
            </div>
            <div className="cnae-analise__tributo">
              <strong>PIS e Cofins</strong>
              <LinhaParametro rotulo="PIS" valor={lp.pis_cofins?.pis_aliquota} />
              <LinhaParametro rotulo="Cofins" valor={lp.pis_cofins?.cofins_aliquota} />
            </div>
          </div>
        </div>
      )}

      {!!fundamentos.length && (
        <details className="cnae-analise__fontes">
          <summary>Fundamentos registrados ({fundamentos.length})</summary>
          <ul>
            {fundamentos.map((fundamento) => <li key={fundamento}>{fundamento}</li>)}
          </ul>
        </details>
      )}

      <p className="cnae-analise__aviso">{analise.aviso}</p>
    </section>
  );
}

function CnaePageContent() {
  const searchParams = useSearchParams();
  const qFromUrl = searchParams.get('q') || '';
  const [termo, setTermo] = useState(qFromUrl);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resultados, setResultados] = useState([]);
  const [catalogo, setCatalogo] = useState([]);
  const [codigosFiltro, setCodigosFiltro] = useState(null);
  const [gruposAbertos, setGruposAbertos] = useState(() => new Set());
  const [grupoSelecionado, setGrupoSelecionado] = useState('');
  const [cnaeExpandido, setCnaeExpandido] = useState(null);
  const [loadingDetalhes, setLoadingDetalhes] = useState(null);
  const [metaCobertura, setMetaCobertura] = useState(null);
  const [indiceAberto, setIndiceAberto] = useState(true);

  const handlePesquisarFromUrl = useCallback(async (query) => {
    setError('');
    setLoading(true);
    setResultados([]);
    setCnaeExpandido(null);
    try {
      const res = await fetch(getApiUrl(`/api/cnae?q=${encodeURIComponent(query)}&limit=50`), { headers: getApiHeaders() });
      const json = await res.json();
      if (res.ok) {
        const itens = json.itens || [];
        setResultados(itens);
        setCodigosFiltro(new Set(itens.map((item) => item.subclasse.codigo)));
        setGrupoSelecionado('');
        setGruposAbertos(new Set(itens.map((item) => classificarCnae(item).id)));
        setMetaCobertura(json.meta || null);
        if (itens[0]) {
          setLoadingDetalhes(itens[0].subclasse.codigo);
          const detalheRes = await fetch(getApiUrl(`/api/cnae/${encodeURIComponent(itens[0].subclasse.codigo)}`), { headers: getApiHeaders() });
          const detalhe = await detalheRes.json();
          if (detalheRes.ok) setCnaeExpandido(detalhe);
          setLoadingDetalhes(null);
        }
      }
      else setError(json.erro || 'Erro ao pesquisar CNAE');
    } catch (err) {
      setError(err.message || 'Erro ao pesquisar CNAE');
    } finally {
      setLoadingDetalhes(null);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let ativo = true;
    (async () => {
      try {
        const res = await fetch(getApiUrl('/api/cnae/catalogo'), { headers: getApiHeaders() });
        const json = await res.json();
        if (!ativo || !res.ok) return;
        const itens = json.itens || [];
        setCatalogo(itens);
        setMetaCobertura(json.meta || null);
        if (!qFromUrl) setResultados(itens);
      } catch (_) {
        /* A busca livre continua funcionando mesmo se o catálogo não carregar. */
      }
    })();
    return () => { ativo = false; };
  }, [qFromUrl]);

  // Auto-pesquisar quando chegar com ?q= na URL (ex: clicando chip CNAE no chat)
  useEffect(() => {
    if (qFromUrl && qFromUrl.trim().length >= 2) {
      setTermo(qFromUrl.trim());
      handlePesquisarFromUrl(qFromUrl.trim());
    }
  }, [qFromUrl, handlePesquisarFromUrl]);

  async function handlePesquisar(e) {
    e.preventDefault();
    
    if (!termo || termo.trim().length < 2) {
      setError('Digite pelo menos 2 caracteres para pesquisar.');
      return;
    }

    setError('');
    setLoading(true);
    setResultados([]);
    setCnaeExpandido(null);

    try {
      const res = await fetch(getApiUrl(`/api/cnae?q=${encodeURIComponent(termo.trim())}&limit=50`), { headers: getApiHeaders() });
      const json = await res.json();
      
      if (!res.ok) {
        setError(json.erro || 'Erro ao pesquisar CNAE');
        return;
      }
      
      const itens = json.itens || [];
      setResultados(itens);
      setCodigosFiltro(new Set(itens.map((item) => item.subclasse.codigo)));
      setGrupoSelecionado('');
      setGruposAbertos(new Set(itens.map((item) => classificarCnae(item).id)));
      setMetaCobertura(json.meta || null);
      
      if (itens.length === 0) {
        setError('Nenhum resultado encontrado. Tente outros termos de busca.');
      } else {
        await handleSelecionar(itens[0]);
      }
    } catch (err) {
      setError(err.message || 'Erro ao pesquisar CNAE');
    } finally {
      setLoading(false);
    }
  }

  async function handleSelecionar(item) {
    const codigo = item.subclasse.codigo;
    if (cnaeExpandido?.subclasse.codigo === codigo) {
      setIndiceAberto(false);
      if (window.matchMedia('(max-width: 760px)').matches) {
        requestAnimationFrame(() => document.querySelector('.cnae-ficha')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
      }
      return;
    }
    setLoadingDetalhes(codigo);
    try {
      const res = await fetch(getApiUrl(`/api/cnae/${encodeURIComponent(codigo)}`), { headers: getApiHeaders() });
      const json = await res.json();
      
      if (res.ok) {
        setCnaeExpandido(json);
        setIndiceAberto(false);
        if (window.matchMedia('(max-width: 760px)').matches) {
          requestAnimationFrame(() => document.querySelector('.cnae-ficha')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
        }
      } else {
        setError(json.erro || 'Não foi possível carregar os detalhes deste CNAE.');
      }
    } catch (err) {
      setError(err.message || 'Não foi possível carregar os detalhes deste CNAE.');
    } finally {
      setLoadingDetalhes(null);
    }
  }

  async function handleGrupo(grupo, itens) {
    const vaiAbrir = !gruposAbertos.has(grupo.id);
    setGruposAbertos((atuais) => {
      const proximos = new Set(atuais);
      if (vaiAbrir) proximos.add(grupo.id);
      else proximos.delete(grupo.id);
      return proximos;
    });
    if (!vaiAbrir) return;
    const itensDoGrupo = catalogo.length
      ? catalogo.filter((item) => classificarCnae(item).id === grupo.id)
      : itens;
    setGrupoSelecionado(grupo.id);
    setCodigosFiltro(null);
    setResultados(itensDoGrupo);
    setTermo('');
    if (itensDoGrupo[0]) await handleSelecionar(itensDoGrupo[0]);
  }

  function formatarObservacoes(texto) {
    if (!texto) return null;
    
    // Separar por seções (compreende / NÃO compreende)
    const linhas = texto.split(/\r?\n/).filter(l => l.trim());
    
    let secaoAtual = null;
    const secoes = [];
    let itensAtual = [];
    
    linhas.forEach(linha => {
      const trimmed = linha.trim();
      
      // Detectar início de seção "Esta subclasse compreende"
      if (trimmed.toLowerCase().includes('esta subclasse compreende') && !trimmed.toLowerCase().includes('não')) {
        // Salvar seção anterior se existir
        if (secaoAtual && itensAtual.length > 0) {
          secoes.push({ tipo: secaoAtual, itens: [...itensAtual] });
        }
        secaoAtual = 'compreende';
        itensAtual = [];
        
        // Se tem hífen na mesma linha, extrair o primeiro item
        const match = trimmed.match(/esta subclasse compreende\s*-\s*(.+)/i);
        if (match && match[1]) {
          itensAtual.push(match[1].trim());
        }
      }
      // Detectar início de seção "Esta subclasse NÃO compreende"
      else if (trimmed.toLowerCase().includes('não compreende')) {
        // Salvar seção anterior se existir
        if (secaoAtual && itensAtual.length > 0) {
          secoes.push({ tipo: secaoAtual, itens: [...itensAtual] });
        }
        secaoAtual = 'nao-compreende';
        itensAtual = [];
        
        // Se tem hífen na mesma linha, extrair o primeiro item
        const match = trimmed.match(/não compreende\s*-\s*(.+)/i);
        if (match && match[1]) {
          itensAtual.push(match[1].trim());
        }
      }
      // Itens da lista (começam com #- ou -)
      else if (trimmed.startsWith('#-') || trimmed.startsWith('-')) {
        const item = trimmed.replace(/^#-\s*/, '').replace(/^-\s*/, '').trim();
        if (item && secaoAtual) {
          itensAtual.push(item);
        }
      }
    });
    
    // Adicionar última seção
    if (secaoAtual && itensAtual.length > 0) {
      secoes.push({ tipo: secaoAtual, itens: [...itensAtual] });
    }
    
    return (
      <div className="cnae-observacoes">
        {secoes.map((secao, i) => (
          <div key={i} className={`cnae-observacoes__secao cnae-observacoes__secao--${secao.tipo}`}>
            <h5 className="cnae-observacoes__titulo">
              {secao.tipo === 'compreende' ? 'Esta subclasse compreende:' : 'Esta subclasse NÃO compreende:'}
            </h5>
            <ul className="cnae-observacoes__lista">
              {secao.itens.map((item, j) => (
                <li key={j} className="cnae-observacoes__item">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  }

  const gruposCompletos = useMemo(() => GRUPOS_CNAE
    .map((grupo) => ({
      ...grupo,
      itens: catalogo.filter((item) => classificarCnae(item).id === grupo.id),
    }))
    .filter((grupo) => grupo.itens.length > 0), [catalogo]);

  const gruposVisiveis = useMemo(() => gruposCompletos
    .map((grupo) => ({
      ...grupo,
      itens: codigosFiltro
        ? grupo.itens.filter((item) => codigosFiltro.has(item.subclasse.codigo))
        : grupo.itens,
    }))
    .filter((grupo) => grupo.itens.length > 0), [gruposCompletos, codigosFiltro]);

  const posicaoAtual = resultados.findIndex(
    (item) => item.subclasse.codigo === cnaeExpandido?.subclasse?.codigo
  );
  const anterior = posicaoAtual > 0 ? resultados[posicaoAtual - 1] : null;
  const proximo = posicaoAtual >= 0 && posicaoAtual < resultados.length - 1
    ? resultados[posicaoAtual + 1]
    : null;

  return (
    <div className="cnae-page cnae-page--wide">
      <header className="ui-strip cnae-strip">
        <div className="ui-strip__row">
          <span className="cnae-header__identidade">
            <span>
              <strong>Consultor de CNAEs</strong>
              <small>Classificação oficial e análise tributária</small>
            </span>
          </span>
          <select
            className="ui-input cnae-strip__profissao"
            value={grupoSelecionado}
            onChange={(event) => {
              const grupo = gruposCompletos.find((item) => item.id === event.target.value);
              if (grupo) handleGrupo(grupo, grupo.itens);
            }}
            aria-label="Escolher profissão ou atividade"
          >
            <option value="">Escolher profissão ou atividade</option>
            {gruposCompletos.map((grupo) => (
              <option key={grupo.id} value={grupo.id}>{grupo.nome} ({grupo.itens.length})</option>
            ))}
          </select>
          <span className="ui-strip__spacer" />
          <button type="button" className="ui-btn-ghost cnae-nav" disabled={!anterior} onClick={() => anterior && handleSelecionar(anterior)}>
            ◀ {anterior ? formatarCodigoCnae(anterior.subclasse.codigo) : 'início'}
          </button>
          <span className="cnae-strip__atual">
            {cnaeExpandido ? formatarCodigoCnae(cnaeExpandido.subclasse.codigo) : '—'}
          </span>
          <button type="button" className="ui-btn-ghost cnae-nav" disabled={!proximo} onClick={() => proximo && handleSelecionar(proximo)}>
            {proximo ? formatarCodigoCnae(proximo.subclasse.codigo) : 'fim'} ▶
          </button>
          <span className="ui-strip__sep" />
          <span className="cnae-strip__contador" title="resultados · fichas revisadas">
            {resultados.length} CNAEs · {metaCobertura?.fichas_revisadas || 257} ✓
          </span>
        </div>
      </header>

      {error && <div className="cnae-page__erro">{error}</div>}

      <button type="button" className="cnae-indice-toggle" aria-expanded={indiceAberto} onClick={() => setIndiceAberto((aberto) => !aberto)}>
        {indiceAberto ? 'Ocultar índice de CNAEs' : 'Mostrar índice de CNAEs'}
      </button>

      <div className={`cnae-leitor ${indiceAberto ? 'cnae-leitor--indice-aberto' : 'cnae-leitor--indice-fechado'}`}>
        <aside className="cnae-indice" aria-label="Profissões e resultados CNAE">
          <form onSubmit={handlePesquisar} className="cnae-indice__busca">
            <input
              type="text"
              id="cnae-termo"
              className="ui-input"
              placeholder="Buscar CNAE ou assunto..."
              value={termo}
              onChange={(event) => setTermo(event.target.value)}
              aria-label="Buscar CNAE ou assunto"
            />
            <button type="submit" className="ui-btn-ghost" disabled={loading} aria-label="Pesquisar CNAE">
              {loading ? '…' : '⌕'}
            </button>
          </form>

          <section className="cnae-indice__arvore" aria-label="CNAEs por atividade">
            <div className="cnae-indice__cabecalho">
              <strong>{codigosFiltro ? `${resultados.length} resultados` : `${catalogo.length} CNAEs por atividade`}</strong>
            </div>
            <div className="cnae-indice__lista">
              {gruposVisiveis.map((grupo) => {
                const aberto = gruposAbertos.has(grupo.id);
                return (
                  <div className="cnae-indice__grupo" key={grupo.id}>
                    <button
                      type="button"
                      className={`cnae-indice__grupo-btn ${grupoSelecionado === grupo.id ? 'cnae-indice__grupo-btn--ativo' : ''}`}
                      aria-expanded={aberto}
                      onClick={() => handleGrupo(grupo, grupo.itens)}
                    >
                      <span className={`cnae-indice__seta ${aberto ? 'cnae-indice__seta--aberta' : ''}`} aria-hidden="true">›</span>
                      <strong>{grupo.nome}</strong>
                      <small>{grupo.itens.length}</small>
                    </button>
                    {aberto && (
                      <div className="cnae-indice__grupo-itens">
                        {grupo.itens.map((item) => {
                          const selecionado = cnaeExpandido?.subclasse?.codigo === item.subclasse.codigo;
                          const carregando = loadingDetalhes === item.subclasse.codigo;
                          return (
                            <button
                              type="button"
                              key={item.subclasse.codigo}
                              className={`cnae-indice__item ${selecionado ? 'cnae-indice__item--ativo' : ''}`}
                              onClick={() => handleSelecionar(item)}
                            >
                              <span>{formatarCodigoCnae(item.subclasse.codigo)}</span>
                              <strong>{item.subclasse.descricao}</strong>
                              {carregando && <small>Carregando…</small>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </aside>

        <main className="cnae-ficha ui-scroll-y">
          {!cnaeExpandido ? (
            <div className="cnae-ficha__vazia">
              <span aria-hidden="true">⌕</span>
              <h2>Escolha uma profissão ou atividade</h2>
              <p>Pesquise como você fala. O leitor localiza o CNAE oficial e abre uma ficha por vez.</p>
            </div>
          ) : (
            <article className="cnae-ficha__conteudo">
              <header className="cnae-ficha__cabecalho">
                <div>
                  <p className="cnae-ficha__trilha">
                    <strong>SEÇÃO {cnaeExpandido.secao.codigo}</strong> {cnaeExpandido.secao.descricao}
                    <span> · </span><strong>DIVISÃO {formatarCodigoCnae(cnaeExpandido.divisao.codigo)}</strong> {cnaeExpandido.divisao.descricao}
                  </p>
                  <p className="cnae-ficha__codigo">{formatarCodigoCnae(cnaeExpandido.subclasse.codigo)}</p>
                  <h2>{cnaeExpandido.subclasse.descricao}</h2>
                  <p>{cnaeExpandido.divisao.descricao} <span>›</span> {cnaeExpandido.classe.descricao}</p>
                </div>
              </header>

              <section className="cnae-ficha__hierarquia" aria-labelledby="cnae-hierarquia-titulo">
                <h3 id="cnae-hierarquia-titulo">Classificação oficial</h3>
                <div className="cnae-ficha__caminho">
                  {[
                    ['Seção', `${cnaeExpandido.secao.codigo} — ${cnaeExpandido.secao.descricao}`],
                    ['Divisão', `${formatarCodigoCnae(cnaeExpandido.divisao.codigo)} — ${cnaeExpandido.divisao.descricao}`],
                    ['Grupo', `${formatarCodigoCnae(cnaeExpandido.grupo.codigo)} — ${cnaeExpandido.grupo.descricao}`],
                    ['Classe', `${formatarCodigoCnae(cnaeExpandido.classe.codigo)} — ${cnaeExpandido.classe.descricao}`],
                  ].map(([rotulo, valor]) => (
                    <div key={rotulo}><span>{rotulo}</span><strong>{valor}</strong></div>
                  ))}
                </div>
              </section>

              {cnaeExpandido.subclasse.observacoes && (
                <section className="cnae-detalhes__observacoes">
                  <h3 className="cnae-detalhes__observacoes-title">O que esta atividade compreende</h3>
                  {formatarObservacoes(cnaeExpandido.subclasse.observacoes)}
                </section>
              )}

              <footer className="cnae-ficha__rodape">
                <a
                  href={`https://concla.ibge.gov.br/busca-online-cnae.html?view=subclasse&tipo=cnae&versao=10&subclasse=${cnaeExpandido.subclasse.codigo}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cnae-detalhes__link"
                >
                  Conferir no IBGE ↗
                </a>
              </footer>
            </article>
          )}
        </main>

        <aside className="cnae-estudo ui-scroll-y" aria-label="Estudo tributário do CNAE">
          {cnaeExpandido ? (
            <AnaliseTributaria analise={cnaeExpandido.analise_tributaria} />
          ) : (
            <div className="cnae-estudo__vazio">
              <span aria-hidden="true">◉</span>
              <h2>Estudo do CNAE</h2>
              <p>Selecione uma atividade para consultar a ficha tributária organizada.</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

export default function CnaePage() {
  return (
    <Suspense fallback={
      <div className="cnae-page">
        <h1 className="cnae-page__title">Pesquisa CNAE</h1>
        <p className="cnae-page__subtitle">Carregando...</p>
      </div>
    }>
      <CnaePageContent />
    </Suspense>
  );
}
