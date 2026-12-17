'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import EmpresaConfigCard from './EmpresaConfigCard';
import AtualizarReceitaPanel from './AtualizarReceitaPanel';
import CnaeSearch from '@/components/CnaeSearch/CnaeSearch';
import LinkContabilizeiCnae from '@/components/CnaeSearch/LinkContabilizeiCnae';
import CnaeAnexoChips from '@/components/CnaeSearch/CnaeAnexoChips';
import contabilService from '@/services/contabilService';

const REGIME_LABEL_DETALHE = {
  simples_nacional: 'Simples Nacional',
  lucro_presumido: 'Lucro Presumido',
  mei: 'MEI',
  lucro_real: 'Lucro Real',
};

const REGIME_OPCOES = [
  { v: 'lucro_presumido', l: 'Lucro Presumido' },
  { v: 'simples_nacional', l: 'Simples Nacional' },
  { v: 'mei', l: 'MEI' },
  { v: 'lucro_real', l: 'Lucro Real' },
];

function formatCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length !== 14) return d;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatCpf(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  if (d.length !== 11) return d;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatCep(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function formatDate(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const match = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : s;
}

function Campo({ label, value, editando, onChange, name, type = 'text', accent }) {
  if (!editando) {
    return (
      <div className="cadastro-field">
        <span className="cadastro-field__label">{label}</span>
        <span className={`cadastro-field__value ${accent ? 'cadastro-field__value--accent' : ''}`}>{value ?? '—'}</span>
      </div>
    );
  }
  return (
    <div className="cadastro-field cadastro-field--edit">
      <label className="cadastro-field__label" htmlFor={name}>{label}</label>
      {type === 'select-regime' ? (
        <select id={name} className="cadastro-field__input ui-input" value={value || ''} onChange={(e) => onChange(name, e.target.value)}>
          {REGIME_OPCOES.map((o) => (
            <option key={o.v} value={o.v}>{o.l}</option>
          ))}
        </select>
      ) : (
        <input
          id={name}
          className="cadastro-field__input ui-input"
          type={type}
          value={value ?? ''}
          onChange={(e) => onChange(name, e.target.value)}
        />
      )}
    </div>
  );
}

const ESOCIAL_VAZIO = {
  ativo: false,
  pro_labore_mensal: '',
  data_inicio: '',
  nis: '',
  cbo: '',
  categoria: '722',
};

export const PARCELAMENTO_VAZIO = {
  ativo: true,
  tipo: 'das_sn',
  descricao: '',
  valor_parcela: '',
  data_inicio: '',
  data_fim: '',
};

const TIPOS_PARCELAMENTO = [
  { v: 'das_sn', l: 'Parcelamento DAS (Simples Nacional)' },
  { v: 'das_mei', l: 'Parcelamento DAS (MEI)' },
  { v: 'refis', l: 'REFIS' },
  { v: 'pert', l: 'PERT / PERTSN' },
  { v: 'parc_lp', l: 'Parcelamento LP (PIS/COFINS/IRPJ)' },
  { v: 'outro', l: 'Outro parcelamento' },
];

export const QSA_VAZIO = {
  nome_socio: '',
  qualificacao_socio: 'Sócio-Administrador',
  data_entrada_sociedade: '',
  cnpj_cpf_do_socio: '',
  faixa_etaria: '',
  nome_representante_legal: '',
  qualificacao_representante_legal: '',
  pais: 'BRASIL',
  esocial: { ...ESOCIAL_VAZIO },
};

function formatMoney(v) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function dig7Cnae(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length >= 7) return d.slice(0, 7);
  return d || '';
}

export function cloneEmpresaDraft(empresa) {
  if (!empresa) return null;
  return {
    ...empresa,
    qsa: Array.isArray(empresa.qsa)
      ? empresa.qsa.map((s) => ({
        ...s,
        esocial: { ...ESOCIAL_VAZIO, ...(s.esocial || {}) },
      }))
      : [],
    cnaes_secundarios: Array.isArray(empresa.cnaes_secundarios)
      ? empresa.cnaes_secundarios.map((c) => ({ ...c }))
      : [],
    regime_tributario_anos: Array.isArray(empresa.regime_tributario_anos)
      ? empresa.regime_tributario_anos.map((r) => ({ ...r }))
      : [],
    parcelamentos: Array.isArray(empresa.parcelamentos)
      ? empresa.parcelamentos.map((p) => ({ ...PARCELAMENTO_VAZIO, ...p }))
      : [],
  };
}

const CNAE_SEC_VAZIO = { codigo: '', descricao: '' };
const REGIME_ANO_VAZIO = { ano: '', forma_de_tributacao: '' };

const CARD = {
  DADOS: 'dados',
  ENDERECO: 'endereco',
  CNAE: 'cnae',
  REGIME: 'regime',
  QSA: 'qsa',
  ESOCIAL: 'esocial',
  PARCELAMENTO: 'parcelamento',
};

export default function DadosEmpresaPanel({
  empresa,
  loading,
  onSave,
  painelExtra,
  solicitarAbrirQsa,
  onSocioSalvo,
}) {
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [cepMsg, setCepMsg] = useState(null);
  const [cardEditando, setCardEditando] = useState(null);
  const [draft, setDraft] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [anexoPorCnae, setAnexoPorCnae] = useState({});
  const [atualizandoReceita, setAtualizandoReceita] = useState(false);
  const cepFetchLock = useRef(false);
  const qsaCardRef = useRef(null);

  const codigosCnaeAnexoKey = useMemo(() => {
    const src = (cardEditando === CARD.CNAE && draft) ? draft : empresa;
    if (!src) return '';
    const list = [src.cnae_fiscal];
    if (Array.isArray(src.cnaes_secundarios)) {
      src.cnaes_secundarios.forEach((c) => list.push(c?.codigo));
    }
    return [...new Set(list.map(dig7Cnae).filter((c) => c.length === 7))].sort().join(',');
  }, [empresa, draft, cardEditando]);

  useEffect(() => {
    if (!codigosCnaeAnexoKey) {
      setAnexoPorCnae({});
      return undefined;
    }
    let cancel = false;
    contabilService
      .lookupCnaeAnexoSimples(codigosCnaeAnexoKey.split(','))
      .then((r) => {
        if (cancel) return;
        const map = {};
        for (const d of r?.detalhes || []) {
          if (d?.codigo) map[dig7Cnae(d.codigo)] = d;
        }
        setAnexoPorCnae(map);
      })
      .catch(() => {
        if (!cancel) setAnexoPorCnae({});
      });
    return () => { cancel = true; };
  }, [codigosCnaeAnexoKey]);

  useEffect(() => {
    if (!cardEditando) {
      setCepMsg(null);
      setBuscandoCep(false);
    }
  }, [cardEditando]);

  useEffect(() => {
    setCardEditando(null);
    setDraft(null);
    setAtualizandoReceita(false);
  }, [empresa?.id]);

  useEffect(() => {
    if (!solicitarAbrirQsa) return;
    iniciarCard(CARD.QSA);
    const t = window.setTimeout(() => {
      qsaCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(t);
  }, [solicitarAbrirQsa]);

  if (!empresa && !loading) return null;
  if (loading) {
    return (
      <div className="cadastro-form cadastro-form--dados" style={{ padding: 24 }}>
        <p className="cadastro-page__subtitle">Carregando...</p>
      </div>
    );
  }

  const editandoDados = cardEditando === CARD.DADOS;
  const editandoEndereco = cardEditando === CARD.ENDERECO;
  const editandoCnae = cardEditando === CARD.CNAE;
  const editandoRegime = cardEditando === CARD.REGIME;
  const editandoQsa = cardEditando === CARD.QSA;
  const editandoParcelamento = cardEditando === CARD.PARCELAMENTO;

  const dDados = editandoDados && draft ? draft : empresa;
  const dEndereco = editandoEndereco && draft ? draft : empresa;
  const dCnae = editandoCnae && draft ? draft : empresa;
  const dRegime = editandoRegime && draft ? draft : empresa;
  const qsa = Array.isArray((editandoQsa && draft ? draft : empresa).qsa)
    ? (editandoQsa && draft ? draft : empresa).qsa
    : [];
  const parcelamentos = Array.isArray((editandoParcelamento && draft ? draft : empresa).parcelamentos)
    ? (editandoParcelamento && draft ? draft : empresa).parcelamentos
    : [];

  const regimeLabel = REGIME_LABEL_DETALHE[dRegime.regime_tributario] || dRegime.regime_tributario || '—';
  const regimeAnosDados = Array.isArray(dDados?.regime_tributario_anos) ? dDados.regime_tributario_anos : [];
  const cnaesSecundarios = Array.isArray(dCnae.cnaes_secundarios) ? dCnae.cnaes_secundarios : [];

  function iniciarCard(cardId) {
    if (!empresa) return;
    const base = cloneEmpresaDraft(empresa);
    if (cardId === CARD.QSA && (!base.qsa || base.qsa.length === 0)) {
      base.qsa = [{ ...QSA_VAZIO, esocial: { ...ESOCIAL_VAZIO } }];
    }
    if (cardId === CARD.PARCELAMENTO && (!base.parcelamentos || base.parcelamentos.length === 0)) {
      base.parcelamentos = [{ ...PARCELAMENTO_VAZIO }];
    }
    setDraft(base);
    setCardEditando(cardId);
  }

  function cancelarCard() {
    setCardEditando(null);
    setDraft(null);
    setCepMsg(null);
  }

  async function salvarCard() {
    if (!draft || !onSave) return;
    const eraQsa = cardEditando === CARD.QSA;
    const eraParcelamento = cardEditando === CARD.PARCELAMENTO;
    setSalvando(true);
    try {
      // Parcelamento: envia só a lista — evita regravar QSA/sócios (CPF cifrado) sem necessidade.
      await onSave(
        eraParcelamento
          ? { parcelamentos: Array.isArray(draft.parcelamentos) ? draft.parcelamentos : [] }
          : draft
      );
      setCardEditando(null);
      setDraft(null);
      if (eraQsa && onSocioSalvo) onSocioSalvo();
    } catch {
      /* erro exibido pelo pai */
    } finally {
      setSalvando(false);
    }
  }

  function renderCardActions(cardId, { labelEditar = 'Editar', extraEditando = null } = {}) {
    if (cardEditando && cardEditando !== cardId) return null;
    const editando = cardEditando === cardId;
    if (editando) {
      return (
        <>
          {extraEditando}
          <button type="button" className="ui-btn-ghost empresa-config-card__btn" onClick={cancelarCard} disabled={salvando}>
            Cancelar
          </button>
          <button type="button" className="ui-btn-primary empresa-config-card__btn" onClick={salvarCard} disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      );
    }
    return (
      <button type="button" className="ui-btn-primary empresa-config-card__btn" onClick={() => iniciarCard(cardId)}>
        {labelEditar}
      </button>
    );
  }

  function patchField(name, value) {
    setDraft((prev) => (prev ? { ...prev, [name]: value } : prev));
  }

  function patchFields(fields) {
    setDraft((prev) => (prev ? { ...prev, ...fields } : prev));
  }

  async function buscarCepViaCep() {
    const digits = onlyDigits(draft?.cep);
    setCepMsg(null);
    if (digits.length !== 8) {
      setCepMsg('Informe o CEP com 8 dígitos.');
      return;
    }
    if (cepFetchLock.current) return;
    cepFetchLock.current = true;
    setBuscandoCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      if (!res.ok) throw new Error('http');
      const j = await res.json();
      if (j.erro) {
        setCepMsg('CEP não encontrado.');
        return;
      }
      const ibge = j.ibge ? Number(j.ibge) : null;
      patchFields({
        cep: formatCep(digits),
        logradouro: j.logradouro ? String(j.logradouro).trim() : draft.logradouro,
        bairro: j.bairro ? String(j.bairro).trim() : draft.bairro,
        municipio: j.localidade ? String(j.localidade).trim() : draft.municipio,
        uf: j.uf ? String(j.uf).trim().toUpperCase().slice(0, 2) : draft.uf,
        codigo_municipio_ibge: ibge,
        codigo_municipio: j.ibge ? String(j.ibge) : draft.codigo_municipio,
      });
      setCepMsg('Endereço preenchido pelo CEP. Confira número e complemento.');
    } catch {
      setCepMsg('Não foi possível consultar o CEP. Verifique a conexão.');
    } finally {
      setBuscandoCep(false);
      cepFetchLock.current = false;
    }
  }

  function handleCepBlur() {
    if (cardEditando !== CARD.ENDERECO) return;
    if (onlyDigits(draft?.cep).length === 8) {
      buscarCepViaCep();
    }
  }

  function handleCepChange(e) {
    const masked = formatCep(e.target.value);
    setCepMsg(null);
    patchField('cep', masked);
  }

  function patchQsa(index, field, value) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.qsa || [])];
      next[index] = { ...next[index], [field]: value };
      return { ...prev, qsa: next };
    });
  }

  function addSocio() {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, qsa: [...(prev.qsa || []), { ...QSA_VAZIO, esocial: { ...ESOCIAL_VAZIO } }] };
    });
  }

  function removeSocio(index) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.qsa || [])];
      next.splice(index, 1);
      return { ...prev, qsa: next };
    });
  }

  function patchParcelamento(index, field, value) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.parcelamentos || [])];
      next[index] = { ...PARCELAMENTO_VAZIO, ...next[index], [field]: value };
      return { ...prev, parcelamentos: next };
    });
  }

  function addParcelamento() {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        parcelamentos: [...(prev.parcelamentos || []), { ...PARCELAMENTO_VAZIO }],
      };
    });
  }

  function removeParcelamento(index) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.parcelamentos || [])];
      next.splice(index, 1);
      return { ...prev, parcelamentos: next };
    });
  }

  function cnaeCodigoNumerico(cod) {
    return String(cod || '').replace(/\D/g, '');
  }

  function aplicarCnaePrincipal(item) {
    const cod = cnaeCodigoNumerico(item.subclasse?.codigo);
    patchFields({
      cnae_fiscal: cod ? Number(cod) : null,
      cnae_fiscal_descricao: item.subclasse?.descricao || '',
    });
  }

  function patchCnaeSecundario(index, field, value) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.cnaes_secundarios || [])];
      next[index] = { ...CNAE_SEC_VAZIO, ...next[index], [field]: value };
      return { ...prev, cnaes_secundarios: next };
    });
  }

  function addCnaeSecundarioVazio() {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, cnaes_secundarios: [...(prev.cnaes_secundarios || []), { ...CNAE_SEC_VAZIO }] };
    });
  }

  function aplicarCnaeSecundario(item) {
    const cod = cnaeCodigoNumerico(item.subclasse?.codigo);
    if (!cod) return;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        cnaes_secundarios: [
          ...(prev.cnaes_secundarios || []),
          { codigo: cod, descricao: item.subclasse?.descricao || '' },
        ],
      };
    });
  }

  function removeCnaeSecundario(index) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.cnaes_secundarios || [])];
      next.splice(index, 1);
      return { ...prev, cnaes_secundarios: next };
    });
  }

  function patchRegimeAno(index, field, value) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.regime_tributario_anos || [])];
      next[index] = { ...REGIME_ANO_VAZIO, ...next[index], [field]: value };
      return { ...prev, regime_tributario_anos: next };
    });
  }

  function addRegimeAno() {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, regime_tributario_anos: [...(prev.regime_tributario_anos || []), { ...REGIME_ANO_VAZIO }] };
    });
  }

  function removeRegimeAno(index) {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = [...(prev.regime_tributario_anos || [])];
      next.splice(index, 1);
      return { ...prev, regime_tributario_anos: next };
    });
  }

  function labelTipoParcelamento(cod) {
    const hit = TIPOS_PARCELAMENTO.find((t) => t.v === cod);
    return hit ? hit.l : (cod || '—');
  }

  return (
    <div className="empresa-dados-shell">
      <div className="cadastro-form cadastro-form--dados cadastro-form--unificado">
        <div className="cadastro-form--receita">
          {atualizandoReceita && !cardEditando && (
            <AtualizarReceitaPanel
              empresa={empresa}
              onAplicar={(novo) => onSave(novo)}
              onFechar={() => setAtualizandoReceita(false)}
            />
          )}
          <EmpresaConfigCard
            className={`empresa-dados-empresa-card${editandoDados ? ' empresa-config-card--editando' : ''}`}
            title="Dados da empresa"
            hint="Identificação, contato e opção Simples/MEI. O documento principal não pode ser alterado."
            actions={(
              <>
                {renderCardActions(CARD.DADOS, {
                  labelEditar: 'Editar dados',
                  extraEditando: editandoDados ? (
                    <button type="button" className="ui-btn-ghost empresa-config-card__btn" onClick={addRegimeAno}>
                      + Ano regime
                    </button>
                  ) : null,
                })}
                {!cardEditando && !atualizandoReceita && String(empresa?.cnpj || '').replace(/\D/g, '').length === 14 ? (
                  <button
                    type="button"
                    className="ui-btn-ghost empresa-config-card__btn"
                    onClick={() => setAtualizandoReceita(true)}
                    title="Consulta o CNPJ de novo e mostra o que mudou"
                  >
                    Atualizar pela Receita
                  </button>
                ) : null}
              </>
            )}
          >
            <div className="empresa-config-card__section">
              <h3 className="empresa-config-card__section-title">Identificação</h3>
              <div className="cadastro-section__grid">
                <Campo label="Nº pasta" name="numero_empresa" value={dDados.numero_empresa} editando={editandoDados} onChange={patchField} />
                {['PF', 'PF_CEI'].includes(dDados.tipo_pessoa) ? (
                  <>
                    <Campo label="CPF" value={formatCpf(dDados.cpf)} editando={false} />
                    {dDados.tipo_pessoa === 'PF_CEI' ? (
                      <Campo label={String(dDados.cei_caepf || '').replace(/\D/g, '').length === 14 ? 'CAEPF' : 'CEI'} value={dDados.cei_caepf} editando={false} />
                    ) : null}
                  </>
                ) : (
                  <Campo label="CNPJ" value={formatCnpj(dDados.cnpj)} editando={false} />
                )}
                <Campo label="Razão social" name="razao_social" value={dDados.razao_social} editando={editandoDados} onChange={patchField} />
                <Campo label="Nome fantasia" name="nome_fantasia" value={dDados.nome_fantasia} editando={editandoDados} onChange={patchField} />
                <Campo label="Porte" name="porte" value={dDados.porte} editando={editandoDados} onChange={patchField} />
                <Campo label="Natureza jurídica" name="natureza_juridica" value={dDados.natureza_juridica} editando={editandoDados} onChange={patchField} />
                <Campo label="Situação cadastral" name="descricao_situacao_cadastral" value={dDados.descricao_situacao_cadastral} editando={editandoDados} onChange={patchField} />
                <Campo
                  label="Data início atividade"
                  name="data_inicio_atividade"
                  value={editandoDados ? (dDados.data_inicio_atividade || '') : (formatDate(dDados.data_inicio_atividade) ?? '—')}
                  editando={editandoDados}
                  onChange={patchField}
                />
                <Campo
                  label="Capital social"
                  name="capital_social"
                  value={editandoDados ? dDados.capital_social : (dDados.capital_social != null ? `R$ ${Number(dDados.capital_social).toLocaleString('pt-BR')}` : '—')}
                  editando={editandoDados}
                  onChange={patchField}
                />
                <Campo label="Qualificação do responsável" name="qualificacao_do_responsavel" value={dDados.qualificacao_do_responsavel} editando={editandoDados} onChange={patchField} />
              </div>
            </div>

            <div className="empresa-config-card__section">
              <h3 className="empresa-config-card__section-title">Contato</h3>
              <div className="cadastro-section__grid">
                <Campo label="Telefone 1" name="ddd_telefone_1" value={dDados.ddd_telefone_1} editando={editandoDados} onChange={patchField} />
                <Campo label="Telefone 2" name="ddd_telefone_2" value={dDados.ddd_telefone_2} editando={editandoDados} onChange={patchField} />
                <Campo label="Fax" name="ddd_fax" value={dDados.ddd_fax} editando={editandoDados} onChange={patchField} />
                <Campo label="E-mail" name="email" value={dDados.email} editando={editandoDados} onChange={patchField} type="email" />
              </div>
            </div>

            <div className="empresa-config-card__section cadastro-section--simples-mei">
              <h3 className="empresa-config-card__section-title">Simples Nacional / MEI</h3>
              {editandoDados ? (
                <div className="empresa-dados-simples-checks">
                  <label className="empresa-socio-esocial-check">
                    <input
                      type="checkbox"
                      checked={!!dDados.opcao_pelo_simples}
                      onChange={(e) => patchField('opcao_pelo_simples', e.target.checked)}
                    />
                    <span>Opção pelo Simples Nacional</span>
                  </label>
                  <label className="empresa-socio-esocial-check">
                    <input
                      type="checkbox"
                      checked={!!dDados.opcao_pelo_mei}
                      onChange={(e) => patchField('opcao_pelo_mei', e.target.checked)}
                    />
                    <span>Opção pelo MEI</span>
                  </label>
                </div>
              ) : (
                <div className="cadastro-section__grid">
                  <Campo label="Opção pelo Simples" value={dDados.opcao_pelo_simples ? 'Sim' : 'Não'} editando={false} />
                  <Campo label="Opção pelo MEI" value={dDados.opcao_pelo_mei ? 'Sim' : 'Não'} editando={false} />
                </div>
              )}
              <div className="cadastro-field cadastro-field--block">
                <span className="cadastro-field__label">Regime tributário por ano</span>
                {editandoDados ? (
                  regimeAnosDados.length > 0 ? (
                    <div className="empresa-dados-regime-anos-list">
                      {regimeAnosDados.map((item, i) => (
                        <div key={i} className="empresa-dados-regime-ano-row empresa-config-card__subcard">
                          <Campo label="Ano" value={item.ano} editando onChange={(n, v) => patchRegimeAno(i, 'ano', v)} name={`reg-ano-${i}`} />
                          <Campo label="Forma de tributação" value={item.forma_de_tributacao} editando onChange={(n, v) => patchRegimeAno(i, 'forma_de_tributacao', v)} name={`reg-forma-${i}`} />
                          <button type="button" className="ui-btn-ghost empresa-dados-cnae-rm" onClick={() => removeRegimeAno(i)}>
                            Remover
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="empresa-config-card__empty">Nenhum ano cadastrado — use + Ano regime.</p>
                  )
                ) : regimeAnosDados.length > 0 ? (
                  <ul className="cadastro-list">
                    {regimeAnosDados.map((item, i) => (
                      <li key={i}>{item.ano}: {item.forma_de_tributacao}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="cadastro-field__value">—</span>
                )}
              </div>
            </div>
          </EmpresaConfigCard>

          <EmpresaConfigCard
            className={`empresa-dados-endereco-card${editandoEndereco ? ' empresa-config-card--editando' : ''}`}
            title="Endereço"
            hint="CEP, logradouro e município. Use Buscar CEP para preencher automaticamente."
            actions={renderCardActions(CARD.ENDERECO, { labelEditar: 'Editar endereço' })}
          >
            {editandoEndereco ? (
              <div className="empresa-dados-cep-block">
                <label className="cadastro-field__label" htmlFor="empresa-receita-cep">CEP</label>
                <div className="empresa-dados-cep-row">
                  <input
                    id="empresa-receita-cep"
                    className="cadastro-field__input ui-input"
                    placeholder="00000-000"
                    value={dEndereco.cep || ''}
                    onChange={handleCepChange}
                    onBlur={handleCepBlur}
                    inputMode="numeric"
                    autoComplete="postal-code"
                    maxLength={9}
                  />
                  <button
                    type="button"
                    className="ui-btn-ghost empresa-dados-cep-btn"
                    onClick={buscarCepViaCep}
                    disabled={buscandoCep || onlyDigits(dEndereco.cep).length !== 8}
                  >
                    {buscandoCep ? 'Buscando…' : 'Buscar CEP'}
                  </button>
                </div>
                <p className={`empresa-dados-cep-hint ${cepMsg?.includes('preenchido') ? 'empresa-dados-cep-hint--ok' : cepMsg ? 'empresa-dados-cep-hint--info' : 'empresa-dados-cep-hint--muted'}`}>
                  {cepMsg || 'Digite o CEP e saia do campo ou clique em Buscar — logradouro, bairro, cidade e UF serão preenchidos (ViaCEP).'}
                </p>
              </div>
            ) : null}
            <div className="cadastro-section__grid">
              <Campo label="Tipo logradouro" name="tipo_logradouro" value={dEndereco.tipo_logradouro} editando={editandoEndereco} onChange={patchField} />
              <Campo label="Logradouro" name="logradouro" value={dEndereco.logradouro} editando={editandoEndereco} onChange={patchField} />
              <Campo label="Número" name="numero" value={editandoEndereco ? (dEndereco.numero || '') : (dEndereco.numero || 'S/N')} editando={editandoEndereco} onChange={patchField} />
              <Campo label="Complemento" name="complemento" value={dEndereco.complemento} editando={editandoEndereco} onChange={patchField} />
              <Campo label="Bairro" name="bairro" value={dEndereco.bairro} editando={editandoEndereco} onChange={patchField} />
              <Campo label="Município" name="municipio" value={dEndereco.municipio} editando={editandoEndereco} onChange={patchField} />
              <Campo label="UF" name="uf" value={dEndereco.uf} editando={editandoEndereco} onChange={patchField} />
              {!editandoEndereco && (
                <Campo label="CEP" value={dEndereco.cep ? formatCep(dEndereco.cep) : '—'} editando={false} />
              )}
            </div>
          </EmpresaConfigCard>

          <EmpresaConfigCard
            className={`empresa-dados-cnae-card${editandoCnae ? ' empresa-config-card--editando' : ''}`}
            title="Atividades econômicas (CNAE)"
            hint="CNAE principal e secundários. Use a busca para preencher código e descrição."
            actions={renderCardActions(CARD.CNAE, {
              labelEditar: 'Editar CNAEs',
              extraEditando: editandoCnae ? (
                <button type="button" className="ui-btn-ghost empresa-config-card__btn" onClick={addCnaeSecundarioVazio}>
                  + CNAE secundário
                </button>
              ) : null,
            })}
          >
            {editandoCnae ? (
              <div className="empresa-dados-cnae">
                <div className="empresa-dados-cnae__bloco">
                  <p className="empresa-dados-cnae__titulo">CNAE principal</p>
                  <div className="empresa-dados-cnae__busca">
                    <span className="empresa-dados-cnae__busca-label">Buscar e selecionar</span>
                    <CnaeSearch compact placeholder="Buscar CNAE principal…" onSelect={aplicarCnaePrincipal} />
                  </div>
                  <div className="empresa-dados-cnae__selecionado">
                    <span className="empresa-dados-cnae__selecionado-label">Valor atual</span>
                    <div className="cadastro-section__grid cadastro-section__grid--single">
                      <Campo label="Código CNAE principal" name="cnae_fiscal" value={dCnae.cnae_fiscal ?? ''} editando onChange={patchField} />
                      <Campo label="Descrição CNAE principal" name="cnae_fiscal_descricao" value={dCnae.cnae_fiscal_descricao} editando onChange={patchField} />
                    </div>
                    {dCnae.cnae_fiscal ? (
                      <div className="empresa-dados-cnae__link-row">
                        <CnaeAnexoChips info={anexoPorCnae[dig7Cnae(dCnae.cnae_fiscal)]} />
                        <LinkContabilizeiCnae codigo={dCnae.cnae_fiscal} />
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="empresa-dados-cnae__separador" role="separator" aria-hidden="true" />

                <div className="empresa-dados-cnae__bloco">
                  <p className="empresa-dados-cnae__titulo">CNAEs secundários</p>
                  <div className="empresa-dados-cnae__busca">
                    <span className="empresa-dados-cnae__busca-label">Buscar e adicionar</span>
                    <CnaeSearch compact placeholder="Buscar e adicionar CNAE secundário…" onSelect={aplicarCnaeSecundario} />
                  </div>
                  <div className="empresa-dados-cnae__selecionado">
                    <span className="empresa-dados-cnae__selecionado-label">Lista atual</span>
                    {cnaesSecundarios.length > 0 ? (
                      <div className="empresa-dados-cnae-sec-list">
                        {cnaesSecundarios.map((c, i) => (
                          <div key={i} className="empresa-dados-cnae-sec-row empresa-config-card__subcard">
                            <Campo label="Código" value={c.codigo} editando onChange={(n, v) => patchCnaeSecundario(i, 'codigo', v)} name={`cnae-sec-cod-${i}`} />
                            <Campo label="Descrição" value={c.descricao} editando onChange={(n, v) => patchCnaeSecundario(i, 'descricao', v)} name={`cnae-sec-desc-${i}`} />
                            <div className="empresa-dados-cnae-sec-acoes">
                              <CnaeAnexoChips info={anexoPorCnae[dig7Cnae(c.codigo)]} />
                              <LinkContabilizeiCnae codigo={c.codigo} />
                              <button type="button" className="ui-btn-ghost empresa-dados-cnae-rm" onClick={() => removeCnaeSecundario(i)} title="Remover CNAE">
                                Remover
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="empresa-config-card__empty">Nenhum CNAE secundário — use a busca ou o botão + CNAE secundário.</p>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="cadastro-field cadastro-field--block">
                  <span className="cadastro-field__label">CNAE principal</span>
                  <span className="cadastro-field__value cadastro-field__value--com-acao">
                    <CnaeAnexoChips info={anexoPorCnae[dig7Cnae(dCnae.cnae_fiscal)]} />
                    <span>
                      {dCnae.cnae_fiscal != null ? dCnae.cnae_fiscal : '—'} – {dCnae.cnae_fiscal_descricao || '—'}
                    </span>
                    <LinkContabilizeiCnae codigo={dCnae.cnae_fiscal} />
                  </span>
                </div>
                {cnaesSecundarios.length > 0 ? (
                  <div className="cadastro-field cadastro-field--block">
                    <span className="cadastro-field__label">CNAEs secundários</span>
                    <ul className="cadastro-list">
                      {cnaesSecundarios.map((c, i) => (
                        <li key={i} className="cadastro-list__item--com-acao">
                          <CnaeAnexoChips info={anexoPorCnae[dig7Cnae(c.codigo)]} />
                          <span>{c.codigo} – {c.descricao}</span>
                          <LinkContabilizeiCnae codigo={c.codigo} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="empresa-config-card__empty">Nenhum CNAE secundário cadastrado.</p>
                )}
              </>
            )}
          </EmpresaConfigCard>
        </div>

        <div className="empresa-dados-divisor">
          <h2 className="empresa-dados-divisor__title">Configurações do escritório</h2>
        </div>

        <div className="cadastro-form--config">
          <EmpresaConfigCard
            className={`empresa-regime-card${editandoRegime ? ' empresa-config-card--editando' : ''}`}
            title="Regime na carteira"
            hint="Regime usado na auditoria, obrigações e módulos fiscais do escritório."
            actions={renderCardActions(CARD.REGIME, { labelEditar: 'Alterar regime' })}
          >
            <div className="cadastro-section__grid cadastro-section__grid--single">
              {editandoRegime ? (
                <Campo
                  label="Regime tributário"
                  name="regime_tributario"
                  value={dRegime.regime_tributario}
                  editando
                  onChange={patchField}
                  type="select-regime"
                />
              ) : (
                <Campo label="Regime tributário" value={regimeLabel} editando={false} accent />
              )}
            </div>
          </EmpresaConfigCard>

      <div ref={qsaCardRef}>
      <EmpresaConfigCard
        className={`empresa-qsa-card${editandoQsa ? ' empresa-config-card--editando' : ''}`}
        title="Quadro de sócios (QSA)"
        hint="Empresa sem QSA na Receita? Cadastre os sócios manualmente. Informe CPF completo para MIT, e-Social e declarações."
        actions={renderCardActions(CARD.QSA, {
          labelEditar: qsa.length ? 'Editar sócios' : 'Adicionar sócio',
          extraEditando: editandoQsa && qsa.length > 0 ? (
            <button type="button" className="ui-btn-ghost empresa-config-card__btn" onClick={addSocio}>
              + Outro sócio
            </button>
          ) : null,
        })}
      >
        {editandoQsa && (
          <p className="empresa-dados-qsa-hint empresa-dados-qsa-hint--in-card">
            A Receita costuma mascarar o CPF no QSA. Informe o CPF completo do sócio-administrador e clique em Salvar neste card.
          </p>
        )}
        {!editandoQsa && qsa.length === 0 ? (
          <p className="empresa-config-card__empty">
            Nenhum sócio cadastrado — a Receita não trouxe o QSA deste CNPJ. Use o botão à direita para incluir.
          </p>
        ) : qsa.length === 0 && editandoQsa ? (
          <p className="empresa-config-card__empty">Preencha os dados do sócio abaixo e salve.</p>
        ) : (
          <div className="cadastro-qsa ui-scroll-x">
            <table className="cadastro-qsa__table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Qualificação</th>
                  <th>Data entrada</th>
                  <th>CPF/CNPJ</th>
                  <th>País</th>
                  {editandoQsa && <th />}
                </tr>
              </thead>
              <tbody>
                {qsa.map((s, i) => (
                  <tr key={i}>
                    {editandoQsa ? (
                      <>
                        <td><input className="cadastro-field__input ui-input cadastro-field__input--table" value={s.nome_socio || ''} onChange={(e) => patchQsa(i, 'nome_socio', e.target.value)} /></td>
                        <td><input className="cadastro-field__input ui-input cadastro-field__input--table" value={s.qualificacao_socio || ''} onChange={(e) => patchQsa(i, 'qualificacao_socio', e.target.value)} /></td>
                        <td><input className="cadastro-field__input ui-input cadastro-field__input--table" placeholder="AAAA-MM-DD" value={s.data_entrada_sociedade || ''} onChange={(e) => patchQsa(i, 'data_entrada_sociedade', e.target.value)} /></td>
                        <td>
                          <input
                            className="cadastro-field__input ui-input cadastro-field__input--table cadastro-field__input--cpf"
                            placeholder="000.000.000-00"
                            value={s.cnpj_cpf_do_socio || ''}
                            onChange={(e) => patchQsa(i, 'cnpj_cpf_do_socio', e.target.value)}
                          />
                        </td>
                        <td><input className="cadastro-field__input ui-input cadastro-field__input--table" value={s.pais || 'BRASIL'} onChange={(e) => patchQsa(i, 'pais', e.target.value)} /></td>
                        <td>
                          <button type="button" className="empresa-dados-qsa-rm" onClick={() => removeSocio(i)} title="Remover sócio">×</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td>{s.nome_socio}</td>
                        <td>{s.qualificacao_socio}</td>
                        <td>{formatDate(s.data_entrada_sociedade) ?? '—'}</td>
                        <td className={!String(s.cnpj_cpf_do_socio || '').replace(/\D/g, '').match(/^\d{11}$/) ? 'cadastro-qsa__cpf-pendente' : ''}>
                          {s.cnpj_cpf_do_socio || '—'}
                        </td>
                        <td>{s.pais || '—'}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </EmpresaConfigCard>
      </div>

          <div className="empresa-painel-config empresa-painel-config--tab" aria-label="Configuracoes da empresa">
      {painelExtra}
          </div>
        </div>
      </div>
    </div>
  );
}
