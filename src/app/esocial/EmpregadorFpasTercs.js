'use client';

import { useState, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';

const SETOR_LABEL = {
  industria: 'Indústria (SENAI/SESI)',
  comercio: 'Comércio (SENAC/SESC)',
  servicos: 'Serviços (SENAC/SESC)',
  transporte: 'Transporte (SEST/SENAT)',
  construcao: 'Construção civil',
  rural: 'Rural (SENAR)',
  simples: 'Simples Nacional',
  desconhecido: 'Não identificado',
};

/** Tabela 08 do eSocial — classificação tributária do empregador (S-1000). */
const CLASS_TRIB = [
  { v: '01', l: '01 — Simples Nacional com INSS substituído (Anexos I, II, III e V)' },
  { v: '02', l: '02 — Simples Nacional com INSS não substituído (Anexo IV)' },
  { v: '03', l: '03 — Simples Nacional com atividades substituídas e não substituídas' },
  { v: '04', l: '04 — MEI' },
  { v: '99', l: '99 — Demais pessoas jurídicas (Lucro Presumido / Real)' },
];

/**
 * Dados da empresa no eSocial: o que vai no S-1000/S-1005/S-1020 e na guia da DCTFWeb.
 * O sistema SUGERE pelo CNAE/regime; o contador confirma — nunca decide sozinho.
 * Salvar pela toolbar da tela (ref.salvar) ou pelo botão próprio quando não houver toolbar.
 */
const EmpregadorFpasTercs = forwardRef(function EmpregadorFpasTercs(
  { empresaId, competenciaSugerida, cadastroEnviado = false, onSalvo, onSalvandoChange },
  ref,
) {
  const [cfg, setCfg] = useState(null);
  const [form, setForm] = useState({ classTrib: '', iniValid: '', cnaePrep: '', fpas: '', codTercs: '' });
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');

  const aplicar = useCallback((data) => {
    setCfg(data);
    setForm({
      classTrib: data.classTrib || '',
      // Início no eSocial = 1º mês de pró-labore. Enquanto não foi informado, sugere a competência aberta.
      iniValid: data.iniValidInformado ? data.iniValid : (competenciaSugerida || data.iniValid || ''),
      cnaePrep: data.cnaePrep || '',
      fpas: data.fpas || '',
      codTercs: data.codTercs || '',
    });
  }, [competenciaSugerida]);

  const carregar = useCallback(async () => {
    if (!empresaId) return;
    setLoading(true);
    setErro('');
    try {
      aplicar(await contabilService.getEsocialEmpregadorConfig(empresaId));
    } catch (e) {
      setErro(e.message || 'Erro ao carregar os dados da empresa no eSocial.');
    } finally {
      setLoading(false);
    }
  }, [empresaId, aplicar]);

  useEffect(() => { carregar(); }, [carregar]);

  const patch = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  async function salvar() {
    if (!form.fpas || !form.codTercs || !form.iniValid || form.cnaePrep.length !== 7) {
      notificarToast('Preencha início no eSocial, CNAE (7 dígitos), FPAS e Terceiros.', 'erro');
      return false;
    }
    onSalvandoChange?.(true);
    try {
      const data = await contabilService.salvarEsocialEmpregadorConfig(empresaId, form);
      aplicar(data);
      notificarToast('Dados da empresa no eSocial confirmados e salvos.');
      onSalvo?.(data);
      return true;
    } catch (e) {
      notificarToast(e.message || 'Erro ao salvar os dados da empresa.', 'erro');
      return false;
    } finally {
      onSalvandoChange?.(false);
    }
  }

  useImperativeHandle(ref, () => ({ salvar }));

  if (loading) return <p className="eso-fpas__sub">Carregando dados da empresa…</p>;
  if (erro) return <p className="eso-fpas__msg-err">{erro}</p>;
  if (!cfg) return null;

  const sug = cfg.sugestao || {};
  const baixaConfianca = (sug.confianca || 'media') === 'baixa';
  const divergeSugestao = (form.fpas !== sug.fpas) || (form.codTercs !== sug.codTercs);

  return (
    <div className="eso-empdados">
      {cadastroEnviado && (
        <div className="eso-fpas__warn">
          O cadastro da empresa já está no eSocial. Mudar classificação, início ou CNAE aqui não altera o que foi
          enviado — isso exige evento de alteração (S-1000/S-1005). FPAS e Terceiros seguem valendo para a guia.
        </div>
      )}

      <section className="eso-fpas">
        <div className="eso-fpas__head">
          <h3 className="eso-fpas__title">Empregador — S-1000 / S-1005</h3>
          {cfg.fpasTercsConfirmado && <span className="fis-tag fis-tag--ok">Confirmado</span>}
        </div>
        <p className="eso-fpas__sub">
          Enviado uma única vez por empresa, antes do primeiro pró-labore.
        </p>
        <div className="eso-empdados__grid">
          <label className="eso-field eso-empdados__span2">
            <span className="eso-field__label">Classificação tributária</span>
            <select className="eso-input" value={form.classTrib} onChange={(e) => patch('classTrib', e.target.value)}>
              {CLASS_TRIB.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
            </select>
          </label>
          <label className="eso-field">
            <span className="eso-field__label">Início no eSocial</span>
            <input
              className={`eso-input${form.iniValid ? '' : ' eso-input--req'}`}
              type="month"
              value={form.iniValid}
              onChange={(e) => patch('iniValid', e.target.value)}
            />
            <span className="eso-field__hint">Mês do primeiro pró-labore.</span>
          </label>
          <label className="eso-field">
            <span className="eso-field__label">CNAE preponderante</span>
            <input
              className={`eso-input${form.cnaePrep.length === 7 ? '' : ' eso-input--req'}`}
              value={form.cnaePrep}
              inputMode="numeric"
              onChange={(e) => patch('cnaePrep', e.target.value.replace(/\D/g, '').slice(0, 7))}
              placeholder="0000000"
            />
            <span className="eso-field__hint">
              {cfg.cnaeFiscal ? `CNAE principal do cadastro: ${cfg.cnaeFiscal}` : 'Atividade com mais empregados (S-1005).'}
            </span>
          </label>
        </div>
      </section>

      <section className="eso-fpas">
        <div className="eso-fpas__head">
          <h3 className="eso-fpas__title">FPAS / Terceiros — S-1020 e guia previdenciária</h3>
        </div>
        <p className="eso-fpas__sub">
          Define a guia do INSS (DCTFWeb). Setor do CNAE: <strong>{SETOR_LABEL[sug.setor] || sug.setor || '—'}</strong>.
        </p>

        {(baixaConfianca || !cfg.fpasTercsConfirmado) && (
          <div className="eso-fpas__warn">
            {baixaConfianca
              ? '⚠️ Setor com variação (transporte/construção/rural): a sugestão pode não bater. Confira o código de Terceiros na Tabela 4 / contrato antes de transmitir.'
              : '⚠️ Sugestão automática — confirme antes do primeiro envio desta empresa.'}
          </div>
        )}

        <div className="eso-empdados__grid">
          <label className="eso-field">
            <span className="eso-field__label">FPAS</span>
            <input
              className="eso-input"
              value={form.fpas}
              inputMode="numeric"
              onChange={(e) => patch('fpas', e.target.value.replace(/\D/g, '').slice(0, 3))}
              placeholder="515"
            />
          </label>
          <label className="eso-field">
            <span className="eso-field__label">Código de Terceiros</span>
            <input
              className="eso-input"
              value={form.codTercs}
              inputMode="numeric"
              onChange={(e) => patch('codTercs', e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="0115"
            />
          </label>
        </div>

        <p className="eso-fpas__hint">
          Sugestão do sistema: FPAS <strong>{sug.fpas}</strong> · Terceiros <strong>{sug.codTercs}</strong>
          {divergeSugestao && (
            <button
              type="button"
              className="eso-btn eso-btn--ghost"
              onClick={() => setForm((f) => ({ ...f, fpas: sug.fpas, codTercs: sug.codTercs }))}
            >
              usar sugestão
            </button>
          )}
        </p>
      </section>
    </div>
  );
});

export default EmpregadorFpasTercs;
