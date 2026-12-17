'use client';

import {
  CATEGORIAS_ESOCIAL,
  CATEGORIAS_SEFIP,
  SEXO_OPCOES,
  RACA_OPCOES,
  GRAU_INSTR_OPCOES,
  ESTADO_CIVIL_OPCOES,
} from '@/lib/esocialConstants';
import { campoObrigatorioVazio } from '@/lib/esocialModeloInicial';
import { useRef, useState } from 'react';
import InputReais from './InputReais';

function soDigitos(v) {
  return String(v || '').replace(/\D/g, '');
}

function formatCep(v) {
  const d = soDigitos(v).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

function Field({ label, children, span, obrigatorio, opcional }) {
  const cls = [
    'eso-field',
    span ? 'eso-field--span' : '',
    obrigatorio ? 'eso-field--obrigatorio' : '',
    opcional ? 'eso-field--opcional' : '',
  ].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      <label className="eso-field__label">
        {label}
        {obrigatorio && <span className="eso-field__req"> *</span>}
        {opcional && <span className="eso-field__opt"> (opcional)</span>}
      </label>
      {children}
    </div>
  );
}

function req(draft, path) {
  return campoObrigatorioVazio(draft, path);
}

export default function SocioEditorPanel({
  draft,
  onChange,
  readOnly,
  competencia,
}) {
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [cepMsg, setCepMsg] = useState(null);
  const cepConsultado = useRef('');

  if (!draft) return null;

  async function buscarCep(cepInformado) {
    const digitos = soDigitos(cepInformado ?? draft.dados?.cep);
    if (digitos.length !== 8) {
      setCepMsg({ tipo: 'info', texto: 'Informe o CEP com 8 dígitos.' });
      return;
    }
    if (buscandoCep) return;
    cepConsultado.current = digitos;
    setBuscandoCep(true);
    setCepMsg(null);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digitos}/json/`);
      if (!res.ok) throw new Error('http');
      const j = await res.json();
      if (j.erro) {
        setCepMsg({ tipo: 'info', texto: 'CEP não encontrado. Preencha o endereço manualmente.' });
        return;
      }
      const atual = draft.dados || {};
      onChange({
        ...draft,
        dados: {
          ...atual,
          cep: formatCep(digitos),
          logradouro: j.logradouro ? String(j.logradouro).trim().toUpperCase() : atual.logradouro,
          bairro: j.bairro ? String(j.bairro).trim().toUpperCase() : atual.bairro,
          municipio: j.localidade ? String(j.localidade).trim().toUpperCase() : atual.municipio,
          uf: j.uf ? String(j.uf).trim().toUpperCase().slice(0, 2) : atual.uf,
          cod_munic: j.ibge ? String(j.ibge) : atual.cod_munic,
        },
      });
      setCepMsg({ tipo: 'ok', texto: 'Endereço e código IBGE preenchidos pelo CEP. Confira e informe número e complemento.' });
    } catch {
      setCepMsg({ tipo: 'info', texto: 'Não foi possível consultar o CEP. Verifique a conexão ou preencha manualmente.' });
    } finally {
      setBuscandoCep(false);
    }
  }

  function aoDigitarCep(e) {
    const mascarado = formatCep(e.target.value);
    setCepMsg(null);
    patchDados('cep', mascarado);
    const digitos = soDigitos(mascarado);
    if (digitos.length === 8 && digitos !== cepConsultado.current) buscarCep(digitos);
  }

  function patch(key, val) {
    onChange({ ...draft, [key]: val });
  }

  function patchDados(key, val) {
    onChange({ ...draft, dados: { ...(draft.dados || {}), [key]: val } });
  }

  const inputCls = (path) => {
    const base = 'eso-input';
    if (readOnly) return base;
    return req(draft, path) ? `${base} eso-input--req` : base;
  };

  const selectCls = (path) => {
    const base = 'eso-input';
    if (readOnly) return base;
    return req(draft, path) ? `${base} eso-input--req` : base;
  };

  return (
    <div className="eso-editor">
      <section className="eso-editor__section">
        <h3 className="eso-editor__title">Identificação</h3>
        <div className="eso-editor__grid">
          <Field label="Nome" obrigatorio>
            <input className={inputCls('nome')} value={draft.nome || ''} disabled={readOnly} onChange={(e) => patch('nome', e.target.value)} />
          </Field>
          <Field label="CPF" obrigatorio>
            <input className={inputCls('cpf')} value={draft.cpf || ''} disabled={readOnly} onChange={(e) => patch('cpf', e.target.value)} placeholder="000.000.000-00" />
          </Field>
          <Field label="Matrícula e-Social">
            <input className={inputCls('matricula')} value={draft.matricula || '1'} disabled={readOnly} onChange={(e) => patch('matricula', e.target.value)} />
          </Field>
          <Field label="Qualificação">
            <input className={inputCls('qualificacao')} value={draft.qualificacao || 'Qualificado'} disabled={readOnly} onChange={(e) => patch('qualificacao', e.target.value)} />
          </Field>
        </div>
      </section>

      <section className="eso-editor__section">
        <h3 className="eso-editor__title">Contrato / e-Social</h3>
        <label className="eso-check">
          <input type="checkbox" checked={!!draft.ativoEsocial} disabled={readOnly} onChange={(e) => patch('ativoEsocial', e.target.checked)} />
          <span>Recebe pró-labore (incluir no e-Social)</span>
        </label>
        <div className="eso-editor__grid">
          <Field label="Início contrato" obrigatorio span>
            <div className="eso-editor__inicio-row">
              <input
                className={inputCls('dataInicioEsocial')}
                type="date"
                value={draft.dataInicioEsocial || ''}
                disabled={readOnly}
                onChange={(e) => patch('dataInicioEsocial', e.target.value)}
              />
            </div>
            <p className="eso-field__hint">
              {draft.dados?.inicio_contrato_fonte
                ? draft.dados.inicio_contrato_fonte
                : `1º dia do primeiro mês de pró-labore (ex.: 1º dia de ${competencia || 'AAAA-MM'}). Use N em cadIni para quem começa o pró-labore agora.`}
            </p>
            {draft.dados?.cad_ini && (
              <p className="eso-field__hint eso-field__hint--cadini">
                cadIni (S-2300): <strong>{draft.dados.cad_ini}</strong>
              </p>
            )}
          </Field>
          <Field label="Pró-labore mensal (R$)" obrigatorio>
            <InputReais
              className={inputCls('proLaboreMensal')}
              value={draft.proLaboreMensal}
              disabled={readOnly}
              onChange={(v) => patch('proLaboreMensal', v)}
              aria-label="Pró-labore mensal em reais"
            />
          </Field>
          <Field label="Categoria SEFIP/GFIP">
            <select className={selectCls('categoriaSefip')} value={draft.categoriaSefip || '11'} disabled={readOnly} onChange={(e) => patch('categoriaSefip', e.target.value)}>
              {CATEGORIAS_SEFIP.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </Field>
          <Field label="Categoria e-Social">
            <select className={selectCls('categoriaEsocial')} value={draft.categoriaEsocial || '722'} disabled={readOnly} onChange={(e) => patch('categoriaEsocial', e.target.value)}>
              {CATEGORIAS_ESOCIAL.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </Field>
          <Field label="CBO">
            <input className={inputCls('cbo')} value={draft.cbo || '252105'} disabled={readOnly} onChange={(e) => patch('cbo', e.target.value)} maxLength={6} />
          </Field>
          <Field label="Cargo">
            <input className={inputCls('nmCargo')} value={draft.nmCargo || 'SOCIO ADMINISTRADOR'} disabled={readOnly} onChange={(e) => patch('nmCargo', e.target.value)} />
          </Field>
          <Field label="Rubrica pró-labore (codRubr)">
            <input className={inputCls('codRubrica')} value={draft.codRubrica || '100'} disabled={readOnly} onChange={(e) => patch('codRubrica', e.target.value)} />
          </Field>
          <Field label="Tabela rubrica (ideTabRubr)">
            <input className={inputCls('ideTabRubr')} value={draft.ideTabRubr || '0001'} disabled={readOnly} onChange={(e) => patch('ideTabRubr', e.target.value)} />
          </Field>
          <Field label="Lotação (codLotacao)">
            <input className={inputCls('codLotacao')} value={draft.codLotacao || '1'} disabled={readOnly} onChange={(e) => patch('codLotacao', e.target.value)} />
          </Field>
          <Field label="NIS / PIS" opcional>
            <input className="eso-input" value={draft.nis || ''} disabled={readOnly} onChange={(e) => patch('nis', e.target.value)} placeholder="Não obrigatório no e-Social" />
          </Field>
          <Field label="cadIni (S-2300)">
            <select className="eso-input" value={draft.dados?.cad_ini || 'N'} disabled={readOnly} onChange={(e) => patchDados('cad_ini', e.target.value)}>
              <option value="N">N — Início após entrada no e-Social</option>
              <option value="S">S — Dirige desde antes (carga inicial)</option>
            </select>
          </Field>
        </div>
      </section>

      <section className="eso-editor__section">
        <h3 className="eso-editor__title">Pessoais (S-2300)</h3>
        <div className="eso-editor__grid">
          <Field label="Data nascimento" obrigatorio>
            <input className={inputCls('dados.dt_nascimento')} type="date" value={draft.dados?.dt_nascimento || ''} disabled={readOnly} onChange={(e) => patchDados('dt_nascimento', e.target.value)} />
          </Field>
          <Field label="Sexo" obrigatorio>
            <select className={selectCls('dados.sexo')} value={draft.dados?.sexo || ''} disabled={readOnly} onChange={(e) => patchDados('sexo', e.target.value)}>
              <option value="">Selecione…</option>
              {SEXO_OPCOES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </Field>
          <Field label="Raça / Cor" obrigatorio>
            <select className={selectCls('dados.raca_cor')} value={draft.dados?.raca_cor || ''} disabled={readOnly} onChange={(e) => patchDados('raca_cor', e.target.value)}>
              <option value="">Selecione…</option>
              {RACA_OPCOES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </Field>
          <Field label="Grau instrução" obrigatorio>
            <select className={selectCls('dados.grau_instr')} value={draft.dados?.grau_instr || '09'} disabled={readOnly} onChange={(e) => patchDados('grau_instr', e.target.value)}>
              {GRAU_INSTR_OPCOES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </Field>
          <Field label="Estado civil">
            <select className="eso-input" value={draft.dados?.est_civ || '1'} disabled={readOnly} onChange={(e) => patchDados('est_civ', e.target.value)}>
              {ESTADO_CIVIL_OPCOES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </Field>
          <Field label="E-mail" opcional>
            <input className="eso-input" type="email" value={draft.dados?.email || ''} disabled={readOnly} onChange={(e) => patchDados('email', e.target.value)} />
          </Field>
          <Field label="Telefone" opcional>
            <input className="eso-input" value={draft.dados?.fone || ''} disabled={readOnly} onChange={(e) => patchDados('fone', e.target.value)} />
          </Field>
        </div>
      </section>

      <section className="eso-editor__section">
        <h3 className="eso-editor__title">Endereço residencial do sócio (S-2300)</h3>
        <div className="eso-editor__grid">
          <Field label="CEP" span>
            <div className="eso-editor__cep-row">
              <input
                className="eso-input"
                value={formatCep(draft.dados?.cep)}
                disabled={readOnly}
                onChange={aoDigitarCep}
                inputMode="numeric"
                placeholder="00000-000"
                aria-label="CEP do sócio"
              />
              {!readOnly && (
                <button
                  type="button"
                  className="eso-btn eso-btn--consulta"
                  disabled={buscandoCep || soDigitos(draft.dados?.cep).length !== 8}
                  onClick={() => buscarCep()}
                >
                  {buscandoCep ? 'Buscando…' : 'Buscar CEP'}
                </button>
              )}
            </div>
            <p className={`eso-field__hint${cepMsg?.tipo === 'ok' ? ' eso-field__hint--cadini' : ''}`}>
              {cepMsg?.texto || 'Digite o CEP da residência do sócio — logradouro, bairro, UF e código IBGE são preenchidos automaticamente.'}
            </p>
          </Field>
          <Field label="Logradouro" span>
            <input className="eso-input" value={draft.dados?.logradouro || ''} disabled={readOnly} onChange={(e) => patchDados('logradouro', e.target.value)} />
          </Field>
          <Field label="Número">
            <input className="eso-input" value={draft.dados?.numero || ''} disabled={readOnly} onChange={(e) => patchDados('numero', e.target.value)} />
          </Field>
          <Field label="Complemento" opcional>
            <input className="eso-input" value={draft.dados?.complemento || ''} disabled={readOnly} onChange={(e) => patchDados('complemento', e.target.value)} />
          </Field>
          <Field label="Bairro">
            <input className="eso-input" value={draft.dados?.bairro || ''} disabled={readOnly} onChange={(e) => patchDados('bairro', e.target.value)} />
          </Field>
          <Field label="Município">
            <input className="eso-input" value={draft.dados?.municipio || ''} disabled={readOnly} onChange={(e) => patchDados('municipio', e.target.value)} />
          </Field>
          <Field label="Cód. município IBGE">
            <input className="eso-input" value={draft.dados?.cod_munic || ''} disabled={readOnly} onChange={(e) => patchDados('cod_munic', soDigitos(e.target.value).slice(0, 7))} inputMode="numeric" maxLength={7} />
          </Field>
          <Field label="UF">
            <input className="eso-input" value={draft.dados?.uf || 'SP'} disabled={readOnly} onChange={(e) => patchDados('uf', e.target.value)} maxLength={2} />
          </Field>
        </div>
      </section>

      {draft.pendencias?.length > 0 && !readOnly && (
        <div className="eso-editor__pendencias">
          <strong>Falta preencher (obrigatório):</strong>
          <ul>
            {draft.pendencias.map((p) => <li key={p}>{p}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
