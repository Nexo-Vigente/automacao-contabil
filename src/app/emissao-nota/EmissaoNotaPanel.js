'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import { useFiscalPage, formatCnpj } from '@/hooks/useFiscalPage';
import FiscalModulePage, { FiscalEmpresaSelect } from '@/components/Fiscal/FiscalModulePage';
import {
  emptyNfseForm,
  prestadorFromEmpresa,
  buildDpsPayload,
  listarCnaesEmpresa,
  labelCnaeAtividade,
  REGIME_NFSE,
} from './nfseFormDefaults';
import '@/app/fiscal-modulos.css';
import '@/app/emissao-nota/emissao-nota.css';
import './EmissaoNotaHub.css';

function formatCep(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function Field({ label, hint, children, className = '' }) {
  return (
    <div className={`nfse-field ${className}`.trim()} title={hint || undefined}>
      <label className="fis-label">{label}</label>
      <div className="nfse-field__control">{children}</div>
      {hint ? <p className="nfse-hint">{hint}</p> : null}
    </div>
  );
}

export default function EmissaoNotaPanel({ embedded = false, empresaIdFixo = null, cartao = null }) {
  const { empresas } = useFiscalPage();
  const [empresaId, setEmpresaId] = useState(
    embedded && empresaIdFixo ? String(empresaIdFixo) : ''
  );
  const [empresa, setEmpresa] = useState(null);
  const [certStatus, setCertStatus] = useState(null);
  const [loadingEmpresa, setLoadingEmpresa] = useState(false);
  const [form, setForm] = useState(emptyNfseForm);
  const [buscandoTomador, setBuscandoTomador] = useState(false);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState(null);
  const [emitindo, setEmitindo] = useState(false);

  const patch = useCallback((fields) => {
    setForm((prev) => ({ ...prev, ...fields }));
  }, []);

  useEffect(() => {
    if (embedded && empresaIdFixo) setEmpresaId(String(empresaIdFixo));
  }, [embedded, empresaIdFixo]);

  useEffect(() => {
    if (!empresaId) {
      setEmpresa(null);
      setCertStatus(null);
      setForm(emptyNfseForm());
      return;
    }
    setLoadingEmpresa(true);
    setErro('');
    setSucesso(null);
    Promise.all([
      contabilService.getEmpresaDetalhes(empresaId),
      contabilService.getCertificadoEmpresa(empresaId).catch(() => ({ configurado: false })),
    ])
      .then(([det, cert]) => {
        setEmpresa(det);
        setCertStatus(cert);
        const base = emptyNfseForm();
        const prest = prestadorFromEmpresa(det);
        const cnaes = listarCnaesEmpresa(det);
        const cnaePadrao = cnaes[0]?.codigo || '';
        const descPadrao = cnaes[0]?.descricao || '';
        setForm({
          ...base,
          ...prest,
          cnaeAtividade: cnaePadrao,
          xDescServ: descPadrao || base.xDescServ,
        });
      })
      .catch(() => {
        setErro('Não foi possível carregar os dados da empresa.');
        setEmpresa(null);
      })
      .finally(() => setLoadingEmpresa(false));
  }, [empresaId]);

  async function buscarTomador() {
    const doc = String(form.tomaDoc || '').replace(/\D/g, '');
    if (form.tomaTipo !== 'cnpj' || doc.length !== 14) {
      setErro('Informe um CNPJ válido (14 dígitos) para consultar.');
      return;
    }
    setBuscandoTomador(true);
    setErro('');
    try {
      const data = await contabilService.consultarCNPJ(doc);
      patch({
        tomaNome: data.razao_social || data.nome_fantasia || '',
        tomaEmail: data.email || '',
        tomaLogradouro: data.logradouro || '',
        tomaNumero: data.numero || '',
        tomaBairro: data.bairro || '',
        tomaMunicipio: data.municipio || '',
        tomaUf: data.uf || '',
        tomaCep: formatCep(data.cep),
        tomaCodMunIbge: data.codigo_municipio_ibge ? String(data.codigo_municipio_ibge) : '',
      });
    } catch (e) {
      setErro(e.message || 'Erro ao consultar CNPJ.');
    } finally {
      setBuscandoTomador(false);
    }
  }

  async function emitir(e) {
    e.preventDefault();
    if (!empresaId || !empresa) return;
    setEmitindo(true);
    setErro('');
    setSucesso(null);
    try {
      const payload = buildDpsPayload(empresa, form);
      const res = await contabilService.emitirNfse(empresaId, payload);
      setSucesso(res);
      if (res?.nDPS) patch({ nDPS: String(res.nDPS) });
    } catch (err) {
      const codigo = err?.data?.codigo || err?.codigo;
      const detalhe = err?.data?.sefin?.mensagens?.join(' · ') || err?.data?.error;
      setErro(
        [err.message || 'Falha na emissão.', codigo ? `(${codigo})` : '', detalhe && detalhe !== err.message ? detalhe : '']
          .filter(Boolean)
          .join(' ')
      );
    } finally {
      setEmitindo(false);
    }
  }

  const regimeLabel = REGIME_NFSE[empresa?.regime_tributario] || empresa?.regime_tributario || '—';
  const certOk = certStatus?.configurado && !certStatus?.expirado && certStatus?.cnpjOk !== false;
  const podeEmitir = !!empresa && certOk && !emitindo && !loadingEmpresa;
  const isHomolog = String(form.tpAmb) !== '1';
  const cnaesAtividade = listarCnaesEmpresa(empresa);

  function selecionarCnaeAtividade(codigo) {
    const item = cnaesAtividade.find((c) => c.codigo === codigo);
    patch({
      cnaeAtividade: codigo,
      xDescServ: item?.descricao || form.xDescServ,
    });
  }

  const pageInner = (
    <FiscalModulePage
      title={embedded ? undefined : 'Emissor de Nota (NFS-e)'}
      subtitle={embedded ? undefined : 'DPS v1.01 — padrão nacional com campos da Reforma Tributária (IBS/CBS).'}
      apiLabel={embedded ? undefined : '🔌 NFS-e Nacional SEFIN'}
      fase={embedded ? undefined : 'Homologação liberada · produção com flag no servidor'}
      idSistema={embedded ? undefined : 'SEFIN'}
      metodo={embedded ? undefined : 'POST /SefinNacional/nfse'}
      footerNote={embedded ? undefined : 'Homologação (tpAmb=2) usa sefin.producaorestrita. Produção exige CNC + NFSE_EMISSAO_PRODUCAO=true.'}
    >
      <div className="nfse-banner">
        <span>ℹ</span>
        <div>
          <strong>Homologação liberada para teste.</strong> Use ambiente <em>2 — Homologação</em> com
          certificado A1. Se o município/CNPJ não estiver no CNC, a SEFIN devolve erro claro — a emissão
          é síncrona (201 aprovada ou rejeição). Produção fica bloqueada no servidor até liberação
          explícita (<code>NFSE_EMISSAO_PRODUCAO=true</code>).
        </div>
      </div>

      <div className="nfse-steps">
        <span className="nfse-step">1. Competência</span>
        <span className="nfse-step">2. Prestador</span>
        <span className="nfse-step">3. Tomador</span>
        <span className="nfse-step">4. Serviço</span>
        <span className="nfse-step">5. Valores / ISS</span>
        <span className="nfse-step">6. Reforma IBS/CBS</span>
      </div>

      {erro && (
        <div className="fis-card" style={{ borderColor: 'var(--error)', color: 'var(--error)', fontSize: 13 }}>
          {erro}
        </div>
      )}

      {sucesso?.aprovada && (
        <div className="fis-card" style={{ borderColor: 'var(--success, #1a7f37)', color: 'var(--success, #1a7f37)', fontSize: 13 }}>
          <strong>{sucesso.simulado ? 'NFS-e simulada (ambiente Simulado).' : `NFS-e aprovada (${sucesso.ambiente}).`}</strong>
          {' '}
          Chave: <code>{sucesso.chaveAcesso || '—'}</code>
          {sucesso.numeroNfse ? <> · Nº {sucesso.numeroNfse}</> : null}
          {sucesso.simulado ? ' · Nada foi enviado à Receita e a nota não entrou no Faturamento.' : sucesso.persistida ? ' · Gravada no Faturamento.' : sucesso.jaExistia ? ' · Já existia no Faturamento.' : sucesso.aviso ? ` · ${sucesso.aviso}` : ''}
        </div>
      )}

      <form onSubmit={emitir}>
        <div className="fis-card nfse-section">
          <div className="nfse-section__head">
            <h2 className="nfse-section__title">Empresa e competência</h2>
          </div>
          {!embedded ? (
            <FiscalEmpresaSelect empresas={empresas} value={empresaId} onChange={setEmpresaId} />
          ) : cartao && (
            <dl className="nfse-prestador-grid">
              <div>
                <dt>Empresa</dt>
                <dd>{cartao.nome_fantasia || cartao.razao_social}</dd>
              </div>
              <div>
                <dt>CNPJ</dt>
                <dd>{formatCnpj(cartao.cnpj)}</dd>
              </div>
            </dl>
          )}
          {loadingEmpresa && <p className="fis-subtitle">Carregando dados…</p>}

          <div className="fis-row">
            <Field label="Data de competência" hint="dCompet — início da prestação (AAAAMMDD na DPS).">
              <input
                className="fis-input"
                type="date"
                value={form.dCompet}
                onChange={(e) => patch({ dCompet: e.target.value })}
                required
              />
            </Field>
            <Field label="Ambiente" hint="tpAmb: 1 Produção · 2 Homologação.">
              <select className="fis-select" value={form.tpAmb} onChange={(e) => patch({ tpAmb: e.target.value })}>
                <option value="2">2 — Homologação (produção restrita)</option>
                <option value="1">1 — Produção</option>
              </select>
            </Field>
          </div>
          <div className="fis-row">
            <Field label="Série DPS" hint="serie — numeração do emissor.">
              <input className="fis-input" value={form.serie} onChange={(e) => patch({ serie: e.target.value })} />
            </Field>
            <Field label="Nº DPS (opcional)" hint="nDPS — sequencial; vazio = automático na API.">
              <input className="fis-input" value={form.nDPS} onChange={(e) => patch({ nDPS: e.target.value })} placeholder="Automático" />
            </Field>
          </div>
        </div>

        {empresa && (
          <>
            <div className="fis-card nfse-section">
              <div className="nfse-section__head">
                <h2 className="nfse-section__title">Prestador</h2>
                <span className="nfse-section__tag">prest</span>
              </div>
              <dl className="nfse-prestador-grid">
                <div>
                  <dt>CNPJ</dt>
                  <dd>{formatCnpj(empresa.cnpj)}</dd>
                </div>
                <div>
                  <dt>Razão social</dt>
                  <dd>{empresa.razao_social}</dd>
                </div>
                <div>
                  <dt>Município emissor (cLocEmi)</dt>
                  <dd>
                    {empresa.municipio} — IBGE {empresa.codigo_municipio_ibge || form.cLocPrestacao || '—'}
                  </dd>
                </div>
                <div>
                  <dt>Regime</dt>
                  <dd>{regimeLabel}</dd>
                </div>
                <div>
                  <dt>CNAE principal</dt>
                  <dd>{empresa.cnae_fiscal || '—'}</dd>
                </div>
                <div>
                  <dt>Certificado A1</dt>
                  <dd>
                    {certOk ? (
                      <span className="fis-tag fis-tag--ok">Configurado</span>
                    ) : (
                      <span className="fis-tag fis-tag--warn">Não configurado / verificar Kanban</span>
                    )}
                  </dd>
                </div>
              </dl>
              <Field
                label="Inscrição municipal (IM)"
                hint="Obrigatória na DPS — cadastre no card da empresa quando tiver o número."
              >
                <input
                  className="fis-input"
                  value={form.inscricaoMunicipal}
                  onChange={(e) => patch({ inscricaoMunicipal: e.target.value })}
                  placeholder="CCM / IM da prefeitura"
                />
              </Field>
              <p className="fis-subtitle" style={{ margin: 0 }}>
                {empresa.logradouro}, {empresa.numero} — {empresa.bairro} — {empresa.municipio}/{empresa.uf} — CEP{' '}
                {formatCep(empresa.cep)}
              </p>
            </div>

            <div className="fis-card nfse-section">
              <div className="nfse-section__head">
                <h2 className="nfse-section__title">Tomador</h2>
                <span className="nfse-section__tag">toma</span>
              </div>
              <div className="fis-row">
                <Field label="Tipo documento">
                  <select className="fis-select" value={form.tomaTipo} onChange={(e) => patch({ tomaTipo: e.target.value })}>
                    <option value="cnpj">CNPJ</option>
                    <option value="cpf">CPF</option>
                  </select>
                </Field>
                <Field label={form.tomaTipo === 'cpf' ? 'CPF' : 'CNPJ'}>
                  <input
                    className="fis-input"
                    value={form.tomaDoc}
                    onChange={(e) => patch({ tomaDoc: e.target.value })}
                    placeholder={form.tomaTipo === 'cpf' ? '000.000.000-00' : '00.000.000/0000-00'}
                  />
                </Field>
              </div>
              <div className="nfse-tomador-actions">
                {form.tomaTipo === 'cnpj' && (
                  <button type="button" className="fis-btn fis-btn--ghost fis-btn--sm" onClick={buscarTomador} disabled={buscandoTomador}>
                    {buscandoTomador ? 'Consultando…' : 'Consultar CNPJ (Receita)'}
                  </button>
                )}
              </div>
              <Field label="Nome / Razão social (xNome)">
                <input className="fis-input" value={form.tomaNome} onChange={(e) => patch({ tomaNome: e.target.value })} required />
              </Field>
              <div className="fis-row">
                <Field label="E-mail">
                  <input className="fis-input" type="email" value={form.tomaEmail} onChange={(e) => patch({ tomaEmail: e.target.value })} />
                </Field>
                <Field label="CEP">
                  <input className="fis-input" value={form.tomaCep} onChange={(e) => patch({ tomaCep: e.target.value })} />
                </Field>
              </div>
              <div className="fis-row">
                <Field label="Logradouro">
                  <input className="fis-input" value={form.tomaLogradouro} onChange={(e) => patch({ tomaLogradouro: e.target.value })} />
                </Field>
                <Field label="Número">
                  <input className="fis-input" value={form.tomaNumero} onChange={(e) => patch({ tomaNumero: e.target.value })} />
                </Field>
              </div>
              <div className="fis-row">
                <Field label="Bairro">
                  <input className="fis-input" value={form.tomaBairro} onChange={(e) => patch({ tomaBairro: e.target.value })} />
                </Field>
                <Field label="Município">
                  <input className="fis-input" value={form.tomaMunicipio} onChange={(e) => patch({ tomaMunicipio: e.target.value })} />
                </Field>
                <Field label="UF">
                  <input className="fis-input" maxLength={2} value={form.tomaUf} onChange={(e) => patch({ tomaUf: e.target.value.toUpperCase() })} />
                </Field>
                <Field label="Cód. IBGE município" hint="cMun — tabela IBGE.">
                  <input className="fis-input" value={form.tomaCodMunIbge} onChange={(e) => patch({ tomaCodMunIbge: e.target.value })} />
                </Field>
              </div>
            </div>

            <div className="fis-card nfse-section">
              <div className="nfse-section__head">
                <h2 className="nfse-section__title">Serviço</h2>
                <span className="nfse-section__tag">serv / cServ</span>
              </div>

              <Field
                label="Atividade (CNAE da empresa)"
                hint="Principal e secundários do cadastro. Ao escolher, preenche a descrição do serviço (você pode editar)."
              >
                {cnaesAtividade.length ? (
                  <select
                    className="fis-select"
                    value={form.cnaeAtividade || ''}
                    onChange={(e) => selecionarCnaeAtividade(e.target.value)}
                    required
                  >
                    <option value="" disabled>
                      Selecione a atividade…
                    </option>
                    {cnaesAtividade.map((c) => (
                      <option key={c.codigo} value={c.codigo}>
                        {labelCnaeAtividade(c)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="nfse-hint nfse-hint--warn">
                    Nenhum CNAE no cadastro desta empresa. Vá em Configuração → dados da Receita e cadastre o CNAE principal (e secundários, se houver).
                  </p>
                )}
              </Field>

              <Field label="Local da prestação (cLocPrestacao)" hint="Código IBGE do município onde o serviço foi prestado.">
                <input
                  className="fis-input"
                  value={form.cLocPrestacao}
                  onChange={(e) => patch({ cLocPrestacao: e.target.value, cLocalidadeIncid: e.target.value })}
                  placeholder="Ex.: 3550308 São Paulo"
                  required
                />
              </Field>
              <div className="fis-row">
                <Field
                  label="Código tributação nacional (cTribNac)"
                  hint="LC 116 — 6 dígitos (não é o CNAE). Ex.: contabilidade 171901 · corretagem 100501."
                >
                  <input
                    className="fis-input"
                    value={form.cTribNac}
                    onChange={(e) => patch({ cTribNac: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                    placeholder="171901"
                    required
                  />
                </Field>
                <Field label="Código tributação municipal (cTribMun)" hint="Opcional — código ISS da prefeitura.">
                  <input className="fis-input" value={form.cTribMun} onChange={(e) => patch({ cTribMun: e.target.value })} />
                </Field>
              </div>
              <Field
                label="Código NBS (cNBS)"
                hint="Reforma — 9 dígitos. Obrigatório na NT; na DPS v1.01 fase educativa pode ser opcional até 2027."
              >
                <input
                  className="fis-input"
                  value={form.cNBS}
                  onChange={(e) => patch({ cNBS: e.target.value.replace(/\D/g, '').slice(0, 9) })}
                  placeholder="000000000"
                />
              </Field>
              <Field label="Descrição do serviço (xDescServ)">
                <textarea
                  className="fis-input"
                  rows={3}
                  value={form.xDescServ}
                  onChange={(e) => patch({ xDescServ: e.target.value })}
                  placeholder="Descrição completa conforme nota"
                  required
                  style={{ resize: 'vertical', minHeight: 72 }}
                />
              </Field>
            </div>

            <div className="fis-card nfse-section">
              <div className="nfse-section__head">
                <h2 className="nfse-section__title">Valores e ISS</h2>
                <span className="nfse-section__tag">valores / trib</span>
              </div>
              <div className="fis-row">
                <Field label="Valor do serviço R$ (vServ)" hint="Valor bruto da nota.">
                  <input
                    className="fis-input"
                    value={form.vServ}
                    onChange={(e) => patch({ vServ: e.target.value })}
                    placeholder="0,00"
                    required
                  />
                </Field>
                <Field label="Alíquota ISS % (pAliq)">
                  <input
                    className="fis-input"
                    value={form.aliquotaIss}
                    onChange={(e) => patch({ aliquotaIss: e.target.value })}
                    placeholder="2,00"
                  />
                </Field>
              </div>
              <div className="fis-row">
                <Field label="Desconto incondicionado R$ (vDescIncond)">
                  <input className="fis-input" value={form.vDescIncond} onChange={(e) => patch({ vDescIncond: e.target.value })} />
                </Field>
                <Field label="Desconto condicionado R$ (vDescCond)">
                  <input className="fis-input" value={form.vDescCond} onChange={(e) => patch({ vDescCond: e.target.value })} />
                </Field>
              </div>
              <div className="fis-row">
                <Field label="Tributação ISS (tribISSQN)" hint="1=Tributável · 2=Imune · 3=Exportação · 4=Não incidência.">
                  <select className="fis-select" value={form.tribISSQN} onChange={(e) => patch({ tribISSQN: e.target.value })}>
                    <option value="1">1 — Tributável</option>
                    <option value="2">2 — Imune</option>
                    <option value="3">3 — Exportação</option>
                    <option value="4">4 — Não incidência</option>
                  </select>
                </Field>
                <Field label="Retenção ISS (tpRetISSQN)" hint="1=Não retido · 2=Retido pelo tomador.">
                  <select className="fis-select" value={form.tpRetISSQN} onChange={(e) => patch({ tpRetISSQN: e.target.value })}>
                    <option value="1">1 — Não retido</option>
                    <option value="2">2 — Retido pelo tomador</option>
                    <option value="3">3 — Retido pelo intermediário</option>
                  </select>
                </Field>
              </div>
            </div>

            <div className="fis-card nfse-section">
              <div className="nfse-section__head">
                <h2 className="nfse-section__title">Reforma Tributária — IBS / CBS</h2>
                <span className="nfse-section__tag nfse-section__tag--reforma">IBSCBS</span>
              </div>
              <p className="nfse-section__intro">
                Grupo <code>IBSCBS</code> da DPS v1.01. Campos do emitente; alíquotas e totais são calculados pelo sistema nacional.
              </p>

              <div className="nfse-form-grid">
                <Field label="Finalidade (finNFSe)">
                  <select className="fis-select" value={form.finNFSe} onChange={(e) => patch({ finNFSe: e.target.value })}>
                    <option value="0">0 — NFS-e regular</option>
                  </select>
                </Field>
                <Field label="Indicador operação (cIndOp)" hint="Código da tabela RTC.">
                  <input className="fis-input" value={form.cIndOp} onChange={(e) => patch({ cIndOp: e.target.value })} placeholder="Ex.: 100301" />
                </Field>
                <Field label="Destinatário (indDest)" hint="0 = tomador · 1 = outro.">
                  <select className="fis-select" value={form.indDest} onChange={(e) => patch({ indDest: e.target.value })}>
                    <option value="0">0 — Tomador é o destinatário</option>
                    <option value="1">1 — Destinatário diferente</option>
                  </select>
                </Field>

                <Field label="Localidade incidência (cLocalidadeIncid)" hint="IBGE — em geral igual ao local da prestação.">
                  <input
                    className="fis-input"
                    value={form.cLocalidadeIncid}
                    onChange={(e) => patch({ cLocalidadeIncid: e.target.value })}
                    placeholder={form.cLocPrestacao || '3550308'}
                  />
                </Field>
                <Field label="Reembolso / repasse (vCalcReeRepRes)" hint="Valores já tributados — reduzem a BC até 2026.">
                  <input className="fis-input" value={form.vCalcReeRepRes} onChange={(e) => patch({ vCalcReeRepRes: e.target.value })} placeholder="0,00" />
                </Field>
                <div className="nfse-field nfse-field--spacer" aria-hidden="true" />

                <Field label="CST IBS/CBS" hint="Situação tributária (tabela RTC).">
                  <input className="fis-input" value={form.cstIbsCbs} onChange={(e) => patch({ cstIbsCbs: e.target.value })} placeholder="000" />
                </Field>
                <Field label="Classificação tributária (cClassTrib)">
                  <input className="fis-input" value={form.cClassTrib} onChange={(e) => patch({ cClassTrib: e.target.value })} placeholder="000000" />
                </Field>
                <Field label="Crédito presumido (cCredPres)" hint="Opcional.">
                  <input className="fis-input" value={form.cCredPres} onChange={(e) => patch({ cCredPres: e.target.value })} />
                </Field>
              </div>

              <p className="nfse-calc-title">Calculados pelo governo na emissão (somente leitura)</p>
              <div className="nfse-ibscbs-calc">
                <div className="nfse-field">
                  <label className="fis-label">Base cálculo (vBC)</label>
                  <input readOnly className="fis-input nfse-field-readonly" placeholder="Sistema calcula" />
                </div>
                <div className="nfse-field">
                  <label className="fis-label">Alíq. IBS UF (pIBSUF)</label>
                  <input readOnly className="fis-input nfse-field-readonly" placeholder="Param. município" />
                </div>
                <div className="nfse-field">
                  <label className="fis-label">Alíq. IBS Mun (pIBSMun)</label>
                  <input readOnly className="fis-input nfse-field-readonly" placeholder="Param. município" />
                </div>
                <div className="nfse-field">
                  <label className="fis-label">Alíq. CBS (pCBS)</label>
                  <input readOnly className="fis-input nfse-field-readonly" placeholder="Param. federal" />
                </div>
                <div className="nfse-field">
                  <label className="fis-label">Total IBS (vIBSTot)</label>
                  <input readOnly className="fis-input nfse-field-readonly" placeholder="Sistema calcula" />
                </div>
                <div className="nfse-field">
                  <label className="fis-label">Total CBS (vCBS)</label>
                  <input readOnly className="fis-input nfse-field-readonly" placeholder="Sistema calcula" />
                </div>
                <div className="nfse-field">
                  <label className="fis-label">Total NF (vTotNF)</label>
                  <input readOnly className="fis-input nfse-field-readonly" placeholder="2026: vLiq" />
                </div>
              </div>
            </div>

            <div className="nfse-footer-emit">
              <button
                type="submit"
                className="fis-btn"
                disabled={!podeEmitir}
                title={
                  !certOk
                    ? 'Cadastre um certificado A1 válido da empresa'
                    : isHomolog
                      ? 'Enviar DPS à SEFIN (produção restrita / homologação)'
                      : 'Produção: exige CNC + NFSE_EMISSAO_PRODUCAO=true no servidor'
                }
              >
                {emitindo
                  ? 'Emitindo…'
                  : isHomolog
                    ? 'Emitir NFS-e (Homologação)'
                    : 'Emitir NFS-e (Produção)'}
              </button>
              <p className="fis-subtitle" style={{ textAlign: 'center', marginTop: 10 }}>
                {certOk
                  ? 'Resposta síncrona da SEFIN: aprovada (201) ou rejeição com mensagem. Sem fila de “aguardar”.'
                  : 'Sem certificado A1 válido o botão fica bloqueado.'}
              </p>
            </div>
          </>
        )}
      </form>
    </FiscalModulePage>
  );

  if (embedded) {
    return <div className="nfse-page nfse-page--hub ui-scroll-y">{pageInner}</div>;
  }

  return pageInner;
}
