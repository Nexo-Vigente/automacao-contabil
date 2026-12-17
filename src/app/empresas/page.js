'use client';

import { useState, useEffect, useMemo, Fragment } from 'react';
import Link from 'next/link';
import contabilService from '@/services/contabilService';
import DeleteModal from '@/components/DeleteModal/DeleteModal';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import SitfisRelatorio from '@/components/Fiscal/SitfisRelatorio';
import { useAuth } from '@/contexts/AuthContext';
import { useAppAlert } from '@/hooks/useAppAlert';
import './empresas.css';
import '../cadastro/cadastro.css';
import '../empresas-quadro/empresas-quadro.css';

const REGIME_ORDEM = ['todos', 'simples_nacional', 'lucro_presumido', 'mei', 'lucro_real'];
const REGIME_LABEL = {
  todos: 'Todos',
  simples_nacional: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido',
  mei: 'MEI',
  lucro_real: 'Lucro Real',
};

function formatCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatCep(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

/** Formata ISO ou YYYY-MM-DD para DD/MM/YYYY. */
function formatDate(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (!s) return null;
  const match = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return s;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function EmpresaSituacaoFiscal({ empresaId }) {
  const [carregando, setCarregando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [erro, setErro] = useState(null);

  async function consultar(e) {
    e?.stopPropagation?.();
    if (!empresaId) return;
    setCarregando(true);
    setErro(null);
    setResultado(null);
    try {
      const data = await contabilService.consultarSituacaoFiscal(empresaId, {
        force: true,
        sync: true,
      });
      setResultado(data);
    } catch (err) {
      setErro(err.message || 'Erro ao consultar situação fiscal.');
    } finally {
      setCarregando(false);
    }
  }

  return (
    <section className="cadastro-section" style={{ marginTop: 8 }}>
      <h2 className="cadastro-section__title">Situação fiscal (Serpro)</h2>
      <p className="cadastro-page__subtitle" style={{ marginBottom: 12 }}>
        Consulta oficial via Integra Contador (SITFIS). Relatório em PDF da Receita Federal.
      </p>
      <button
        type="button"
        className="btn-table-action"
        disabled={carregando}
        onClick={consultar}
      >
        {carregando ? 'Consultando…' : 'Consultar situação fiscal'}
      </button>
      {erro && (
        <p className="cadastro-page__subtitle" style={{ color: '#b91c1c', marginTop: 12 }}>
          {erro}
        </p>
      )}
      {resultado && (
        <div style={{ marginTop: 12 }}>
          <SitfisRelatorio data={resultado} formatCnpj={formatCnpj} />
        </div>
      )}
    </section>
  );
}

// Detalhe igual ao cadastro (todos os campos)
function EmpresaDetalhesExpandido({ empresa, loading }) {
  if (!empresa && !loading) return null;
  if (loading) return <div className="cadastro-form cadastro-form--dados" style={{ padding: 24 }}><p className="cadastro-page__subtitle">Carregando...</p></div>;
  const d = empresa;
  const regimeLabel = REGIME_LABEL[d.regime_tributario] || d.regime_tributario || '—';
  const regimeAnos = d.regime_tributario_anos && Array.isArray(d.regime_tributario_anos) ? d.regime_tributario_anos : [];

  return (
    <div className="cadastro-form cadastro-form--dados" style={{ marginTop: 12 }}>
      <section className="cadastro-section">
        <h2 className="cadastro-section__title">Identificação</h2>
        <div className="cadastro-section__grid">
          <div className="cadastro-field"><span className="cadastro-field__label">CNPJ</span><span className="cadastro-field__value">{formatCnpj(d.cnpj)}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Razão social</span><span className="cadastro-field__value">{d.razao_social || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Nome fantasia</span><span className="cadastro-field__value">{d.nome_fantasia || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Porte</span><span className="cadastro-field__value">{d.porte || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Código porte</span><span className="cadastro-field__value">{d.codigo_porte != null ? d.codigo_porte : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Natureza jurídica</span><span className="cadastro-field__value">{d.natureza_juridica || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Código natureza jurídica</span><span className="cadastro-field__value">{d.codigo_natureza_juridica != null ? d.codigo_natureza_juridica : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Matriz/Filial</span><span className="cadastro-field__value">{d.descricao_identificador_matriz_filial || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Identificador matriz/filial</span><span className="cadastro-field__value">{d.identificador_matriz_filial != null ? d.identificador_matriz_filial : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Situação cadastral</span><span className="cadastro-field__value">{d.descricao_situacao_cadastral || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Código situação cadastral</span><span className="cadastro-field__value">{d.situacao_cadastral != null ? (d.descricao_situacao_cadastral ? `${d.situacao_cadastral} (${d.descricao_situacao_cadastral})` : d.situacao_cadastral) : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Data situação cadastral</span><span className="cadastro-field__value">{formatDate(d.data_situacao_cadastral) ?? '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Motivo situação cadastral</span><span className="cadastro-field__value">{d.descricao_motivo_situacao_cadastral || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Data início atividade</span><span className="cadastro-field__value">{formatDate(d.data_inicio_atividade) ?? '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Capital social</span><span className="cadastro-field__value">{d.capital_social != null ? `R$ ${Number(d.capital_social).toLocaleString('pt-BR')}` : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Qualificação do responsável</span><span className="cadastro-field__value">{d.qualificacao_do_responsavel != null ? d.qualificacao_do_responsavel : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Situação especial</span><span className="cadastro-field__value">{d.situacao_especial || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Data situação especial</span><span className="cadastro-field__value">{formatDate(d.data_situacao_especial) ?? '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Nome cidade no exterior</span><span className="cadastro-field__value">{d.nome_cidade_no_exterior || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">País</span><span className="cadastro-field__value">{d.pais || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Código país</span><span className="cadastro-field__value">{d.codigo_pais != null ? d.codigo_pais : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Ente federativo responsável</span><span className="cadastro-field__value">{d.ente_federativo_responsavel || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Regime tributário</span><span className="cadastro-field__value cadastro-field__value--accent">{regimeLabel}</span></div>
        </div>
      </section>

      <section className="cadastro-section">
        <h2 className="cadastro-section__title">Endereço</h2>
        <div className="cadastro-section__grid">
          <div className="cadastro-field"><span className="cadastro-field__label">Tipo logradouro</span><span className="cadastro-field__value">{d.tipo_logradouro || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Logradouro</span><span className="cadastro-field__value">{d.logradouro || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Número</span><span className="cadastro-field__value">{d.numero || 'S/N'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Complemento</span><span className="cadastro-field__value">{d.complemento || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Bairro</span><span className="cadastro-field__value">{d.bairro || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Município</span><span className="cadastro-field__value">{d.municipio || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Código município</span><span className="cadastro-field__value">{d.codigo_municipio != null ? d.codigo_municipio : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Código município IBGE</span><span className="cadastro-field__value">{d.codigo_municipio_ibge != null ? d.codigo_municipio_ibge : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">UF</span><span className="cadastro-field__value">{d.uf || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">CEP</span><span className="cadastro-field__value">{d.cep ? formatCep(d.cep) : '—'}</span></div>
        </div>
      </section>

      <section className="cadastro-section">
        <h2 className="cadastro-section__title">Contato</h2>
        <div className="cadastro-section__grid">
          <div className="cadastro-field"><span className="cadastro-field__label">Telefone 1</span><span className="cadastro-field__value">{d.ddd_telefone_1 ? `(${String(d.ddd_telefone_1).slice(0, 2)}) ${String(d.ddd_telefone_1).slice(2)}` : '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Telefone 2</span><span className="cadastro-field__value">{d.ddd_telefone_2 || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Fax</span><span className="cadastro-field__value">{d.ddd_fax || '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">E-mail</span><span className="cadastro-field__value">{d.email || '—'}</span></div>
        </div>
      </section>

      <section className="cadastro-section">
        <h2 className="cadastro-section__title">Atividades econômicas</h2>
        <div className="cadastro-field cadastro-field--block">
          <span className="cadastro-field__label">CNAE principal</span>
          <span className="cadastro-field__value">{d.cnae_fiscal != null ? d.cnae_fiscal : '—'} – {d.cnae_fiscal_descricao || '—'}</span>
        </div>
        {d.cnaes_secundarios && Array.isArray(d.cnaes_secundarios) && d.cnaes_secundarios.length > 0 && (
          <div className="cadastro-field cadastro-field--block">
            <span className="cadastro-field__label">CNAEs secundários</span>
            <ul className="cadastro-list">
              {d.cnaes_secundarios.map((c, i) => (
                <li key={i}>{c.codigo} – {c.descricao}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="cadastro-section">
        <h2 className="cadastro-section__title">Simples Nacional / MEI</h2>
        <div className="cadastro-section__grid">
          <div className="cadastro-field"><span className="cadastro-field__label">Opção pelo Simples</span><span className="cadastro-field__value">{d.opcao_pelo_simples ? 'Sim' : 'Não'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Data opção Simples</span><span className="cadastro-field__value">{formatDate(d.data_opcao_simples) ?? '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Data exclusão Simples</span><span className="cadastro-field__value">{formatDate(d.data_exclusao_simples) ?? '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Opção pelo MEI</span><span className="cadastro-field__value">{d.opcao_pelo_mei ? 'Sim' : 'Não'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Data opção MEI</span><span className="cadastro-field__value">{formatDate(d.data_opcao_mei) ?? '—'}</span></div>
          <div className="cadastro-field"><span className="cadastro-field__label">Data exclusão MEI</span><span className="cadastro-field__value">{formatDate(d.data_exclusao_mei) ?? '—'}</span></div>
        </div>
        <div className="cadastro-field cadastro-field--block">
          <span className="cadastro-field__label">Regime tributário por ano</span>
          {regimeAnos.length > 0 ? (
            <ul className="cadastro-list">
              {regimeAnos.map((r, i) => (
                <li key={i}>{r.ano}: {r.forma_de_tributacao}</li>
              ))}
            </ul>
          ) : (
            <span className="cadastro-field__value">—</span>
          )}
        </div>
      </section>

      {d.qsa && Array.isArray(d.qsa) && d.qsa.length > 0 && (
        <section className="cadastro-section">
          <h2 className="cadastro-section__title">Quadro de sócios e administradores (QSA)</h2>
          <div className="cadastro-qsa">
            <table className="cadastro-qsa__table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Qualificação</th>
                  <th>Data entrada</th>
                  <th>CPF/CNPJ</th>
                  <th>Faixa etária</th>
                  <th>Nome rep. legal</th>
                  <th>Qualif. rep. legal</th>
                  <th>País</th>
                </tr>
              </thead>
              <tbody>
                {d.qsa.map((s, i) => (
                  <tr key={i}>
                    <td>{s.nome_socio}</td>
                    <td>{s.qualificacao_socio}</td>
                    <td>{formatDate(s.data_entrada_sociedade) ?? '—'}</td>
                    <td>{s.cnpj_cpf_do_socio || '—'}</td>
                    <td>{s.faixa_etaria || '—'}</td>
                    <td>{s.nome_representante_legal || '—'}</td>
                    <td>{s.qualificacao_representante_legal || '—'}</td>
                    <td>{s.pais || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {d.id != null && <EmpresaSituacaoFiscal empresaId={d.id} />}
    </div>
  );
}

export default function EmpresasPage() {
  const { showAlert, AlertDialog } = useAppAlert();
  const [lista, setLista] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  // Modal de exclusão
  const [empresaParaExcluir, setEmpresaParaExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);
  
  // Estado para expandir
  const [expandedId, setExpandedId] = useState(null);
  
  // Estado para filtro
  const [filtroRegime, setFiltroRegime] = useState('todos');
  const [busca, setBusca] = useState('');

  // Detalhe completo (fetch ao expandir)
  const [detalhePorId, setDetalhePorId] = useState({});
  const [detalheLoadingId, setDetalheLoadingId] = useState(null);

  // Carregar empresas (reage ao login — token do AuthContext)
  const { token, loading: authLoading } = useAuth();

  useEffect(() => {
    let cancelled = false;

    if (authLoading) return;
    if (!token) {
      setLoading(false);
      setError('__LOGIN__');
      return;
    }

    setLoading(true);
    setError('');

    const loadEmpresas = async () => {
      try {
        const data = await contabilService.getEmpresas({
          onRevalidate: (fresh) => { if (!cancelled && Array.isArray(fresh)) setLista(fresh); },
        });
        if (cancelled) return;

        if (Array.isArray(data)) {
          setLista(data);
          setError('');
        } else {
          setLista([]);
          setError('');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Erro ao carregar empresas');
          setLista([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadEmpresas();
    return () => { cancelled = true; };
  }, [token, authLoading]);

  // Abrir modal de exclusão
  function handleAbrirModalExclusao(e, empresa) {
    e.stopPropagation();
    setEmpresaParaExcluir(empresa);
  }

  // Confirmar exclusão
  async function handleConfirmarExclusao() {
    if (!empresaParaExcluir) return;
    
    setExcluindo(true);
    try {
      await contabilService.deleteEmpresa(empresaParaExcluir.id);
      setLista((prev) => prev.filter((e) => e.id !== empresaParaExcluir.id));
      if (expandedId === empresaParaExcluir.id) setExpandedId(null);
      setEmpresaParaExcluir(null);
    } catch (err) {
      showAlert(err.message || 'Erro ao excluir empresa', 'Erro');
    } finally {
      setExcluindo(false);
    }
  }

  // Cancelar exclusão
  function handleCancelarExclusao() {
    setEmpresaParaExcluir(null);
  }

  const toggleExpand = (id) => {
    setExpandedId(prev => prev === id ? null : id);
  };

  // Buscar detalhe ao expandir
  useEffect(() => {
    if (!expandedId) return;
    if (detalhePorId[expandedId] !== undefined) {
      setDetalheLoadingId(null);
      return;
    }
    setDetalheLoadingId(expandedId);
    
    contabilService.getEmpresaDetalhes(expandedId)
      .then((data) => {
        setDetalhePorId((prev) => ({ ...prev, [expandedId]: data }));
      })
      .catch(() => setDetalhePorId((prev) => ({ ...prev, [expandedId]: null })))
      .finally(() => setDetalheLoadingId(null));
  }, [expandedId, detalhePorId]);

  // Filtragem por regime e busca (razão social, CNPJ ou número/código)
  const listaFiltrada = useMemo(() => {
    let result = lista;
    if (filtroRegime !== 'todos') {
      result = result.filter((e) => (e.regime_tributario || 'lucro_presumido') === filtroRegime);
    }
    const termo = (busca || '').trim().toLowerCase();
    if (termo) {
      const cnpjDigits = termo.replace(/\D/g, '');
      const soNumeros = termo.replace(/\D/g, '');
      result = result.filter((e) => {
        const razao = (e.razao_social || '').toLowerCase();
        const cnpj = String(e.cnpj || '').replace(/\D/g, '');
        const idStr = String(e.id);
        const idPadded = idStr.padStart(4, '0');
        const matchRazao = razao.includes(termo);
        const matchCnpj = cnpjDigits.length >= 4 && cnpj.includes(cnpjDigits);
        const matchNumero = soNumeros.length >= 1 && (idStr === soNumeros || idPadded.includes(soNumeros) || soNumeros.includes(idStr));
        return matchRazao || matchCnpj || matchNumero;
      });
    }
    return result;
  }, [lista, filtroRegime, busca]);

  // Contagem para badges
  const counts = useMemo(() => {
    const c = { todos: lista.length };
    REGIME_ORDEM.slice(1).forEach(r => c[r] = 0);
    lista.forEach(e => {
      const r = e.regime_tributario || 'lucro_presumido';
      if (c[r] !== undefined) c[r]++;
    });
    return c;
  }, [lista]);

  return (
    <div className="empresas-page">
      <header className="empresas-header">
        <div>
          <h1 className="empresas-title">Gestão de Empresas</h1>
          <p className="empresas-subtitle">
            Gerencie as empresas cadastradas e seus regimes tributários.
          </p>
        </div>
      </header>

      {/* Busca */}
      {!loading && !error && lista.length > 0 && (
        <div className="empresas-busca">
          <input
            type="text"
            className="empresas-busca__input"
            placeholder="Buscar por razão social, CNPJ ou número..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
      )}

      {/* Tabs de Filtro por regime */}
      {!loading && !error && lista.length > 0 && (
        <div className="empresas-tabs">
          {REGIME_ORDEM.map((regime) => (
            <button
              key={regime}
              type="button"
              className={`tab-btn ${filtroRegime === regime ? 'active' : ''}`}
              onClick={() => setFiltroRegime(regime)}
            >
              {REGIME_LABEL[regime]}
              <span className="tab-badge">{counts[regime]}</span>
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="loading-state">
          <div className="spinner"></div>
          <p>Carregando empresas...</p>
        </div>
      ) : error === '__LOGIN__' ? (
        <LoginPrompt />
      ) : error ? (
        <div className="empty-state">
          <p>{error}</p>
          <button className="btn-table-action" onClick={() => window.location.reload()}>Tentar novamente</button>
        </div>
      ) : lista.length === 0 ? (
        <div className="eq-empty eq-empty--abaixo">
          <p>Você ainda não tem empresas cadastradas.</p>
          <Link href="/cadastro" className="eq-btn">Cadastrar primeira empresa</Link>
        </div>
      ) : listaFiltrada.length === 0 ? (
        <div className="empty-state">
          <p>Nenhum resultado para a busca ou filtro.</p>
        </div>
      ) : (
        <div className="empresas-table-container">
          <table className="empresas-table">
            <thead>
              <tr>
                <th style={{ width: '50px' }}></th>
                <th>Código</th>
                <th>Razão Social</th>
                <th>CNPJ</th>
                <th>Regime Tributário</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {listaFiltrada.map((empresa, index) => {
                const regimeKey = empresa.regime_tributario || 'lucro_presumido';
                const regimeLabel = REGIME_LABEL[regimeKey] || regimeKey;
                const isExpanded = expandedId === empresa.id;
                const detalhe = detalhePorId[empresa.id];
                const detalheLoading = detalheLoadingId === empresa.id;

                return (
                  <Fragment key={empresa.id}>
                    <tr
                      onClick={() => toggleExpand(empresa.id)}
                      className={`empresa-row ${isExpanded ? 'expanded' : ''}`}
                    >
                      <td className="col-chevron">
                        <span className={`chevron ${isExpanded ? 'open' : ''}`}>▼</span>
                      </td>
                      <td className="col-codigo">EMP-{String(index + 1).padStart(4, '0')}</td>
                      <td className="col-razao" title={empresa.razao_social || undefined}>{empresa.razao_social}</td>
                      <td className="col-cnpj">{formatCnpj(empresa.cnpj)}</td>
                      <td>
                        <span className={`status-pill ${regimeKey}`}>
                          {regimeLabel}
                        </span>
                      </td>
                      <td className="actions-cell">
                        <button
                          className="btn-table-action delete"
                          onClick={(e) => handleAbrirModalExclusao(e, empresa)}
                        >
                          Excluir
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="empresa-details-row">
                        <td colSpan="6">
                          <EmpresaDetalhesExpandido
                            empresa={detalhe || null}
                            loading={detalheLoading}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      
      {/* Modal de Exclusão */}
      <DeleteModal
        empresa={empresaParaExcluir}
        onConfirm={handleConfirmarExclusao}
        onCancel={handleCancelarExclusao}
        loading={excluindo}
      />
      {AlertDialog}
    </div>
  );
}
