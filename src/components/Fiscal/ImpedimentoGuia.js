'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import './ImpedimentoGuia.css';

const motivos = {
  valor_minimo: 'Valor abaixo do mínimo de emissão',
  bloqueio_portal: 'Bloqueio ou indisponibilidade do portal',
  outro: 'Outro impedimento de emissão',
};
const moeda = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function ImpedimentoGuia({ documento: doc, regime, empresaId, empresaNome, ano, mes, onAtualizado, disabled }) {
  const [aberto, setAberto] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [motivo, setMotivo] = useState('valor_minimo');
  const [valor, setValor] = useState('');
  const [observacao, setObservacao] = useState('');
  const dialog = useRef(null);
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => { montado.current = false; };
  }, []);
  const contexto = `${regime}:${empresaId}:${ano}:${mes}`;
  const atual = useRef(contexto);
  atual.current = contexto;
  useEffect(() => { setAberto(false); }, [contexto]);
  useEffect(() => {
    if (aberto) dialog.current?.showModal();
  }, [aberto]);
  if (!doc.podeRegistrarImpedimento && !doc.historicoImpedimentos?.length) return null;

  function abrir() {
    setMotivo('valor_minimo');
    const esperado = doc.valorEsperado ?? doc.totalDevido;
    setValor(esperado != null ? Number(esperado).toFixed(2).replace('.', ',') : '');
    setObservacao('');
    setAberto(true);
  }
  async function salvar(e) {
    e.preventDefault();
    if (salvando) return;
    const numero = Number(valor.replace(',', '.'));
    if (!doc.justificado && (!/^\d+([,.]\d{1,2})?$/.test(valor) || numero <= 0)) {
      notificarToast('Informe um valor positivo com até duas casas decimais.', 'erro');
      return;
    }
    const origem = contexto;
    setSalvando(true);
    try {
      const data = await contabilService.registrarImpedimentoGuia(regime, empresaId, {
        ano, mes, tipo: doc.tipo, motivo, valor: numero, observacao,
        acao: doc.justificado ? 'revogar' : 'registrar',
      });
      if (montado.current && atual.current === origem) {
        setAberto(false);
        onAtualizado?.(data);
      }
      notificarToast(doc.justificado ? 'Justificativa revogada. Auditoria atualizada.' : 'Impedimento registrado. Item concluído com justificativa.', 'sucesso');
    } catch (err) {
      notificarToast(err.message || 'Erro ao registrar impedimento.', 'erro');
    } finally { setSalvando(false); }
  }
  return (
    <div className="aud-impedimento">
      {doc.justificado && <p><strong>Feito com justificativa — guia não emitida</strong><br />
        {motivos[doc.impedimento.motivo]} · {moeda(doc.impedimento.valor)}<br />{doc.impedimento.observacao}
      </p>}
      {doc.impedimentoDesatualizado && <p>O valor apurado mudou. Revise e registre novamente o impedimento.</p>}
      {(doc.podeRegistrarImpedimento || doc.justificado) && <button type="button" className="ui-btn-ghost" disabled={disabled || salvando} onClick={abrir}>
        {doc.justificado ? 'Revogar justificativa' : 'Registrar impedimento'}
      </button>}
      {!!doc.historicoImpedimentos?.length && <details>
        <summary>Histórico de impedimentos</summary>
        {doc.historicoImpedimentos.map((evento, i) => <p key={i}>
          <strong>{evento.acao === 'revogar' ? 'Justificativa revogada' : motivos[evento.motivo]}</strong>
          {evento.valor != null && ` · ${moeda(evento.valor)}`}<br />
          {evento.observacao}<br />{evento.responsavel} · {new Date(evento.em).toLocaleString('pt-BR')}
        </p>)}
      </details>}
      {aberto && createPortal(<dialog ref={dialog} className="aud-impedimento-dialog" onCancel={(e) => { if (salvando) e.preventDefault(); else setAberto(false); }}>
        <form onSubmit={salvar}>
          <header><h2>{doc.justificado ? 'Revogar justificativa' : 'Registrar impedimento de emissão'}</h2>
            <p>{empresaNome || `Empresa ${empresaId}`} · {String(mes).padStart(2, '0')}/{ano} · {doc.label}</p>
          </header>
          <div className="aud-impedimento-body ui-scroll-y">
            <p>{doc.justificado ? 'O item volta a exigir a guia. O histórico será preservado.' : 'Conclui este item da auditoria com justificativa. Não registra pagamento, isenção ou transmissão. A guia pode ser enviada depois.'}</p>
            {!doc.justificado && <>
              <label>Motivo<select className="ui-input" value={motivo} onChange={(e) => setMotivo(e.target.value)} disabled={salvando}>
                {Object.entries(motivos).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>Valor da guia (R$)<input className="ui-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} required disabled={salvando} /></label>
            </>}
            <label>{doc.justificado ? 'Motivo da revogação' : 'Observação'}<textarea autoFocus className="ui-input" rows={4} value={observacao} onChange={(e) => setObservacao(e.target.value)} minLength={10} maxLength={2000} required disabled={salvando} placeholder="Descreva o impedimento informado pelo portal." /></label>
          </div>
          <footer><button type="button" className="ui-btn-ghost" disabled={salvando} onClick={() => setAberto(false)}>Cancelar</button>
            <button type="submit" className="ui-btn-primary" disabled={salvando}>{salvando ? 'Salvando…' : doc.justificado ? 'Revogar justificativa' : 'Concluir com justificativa'}</button></footer>
        </form>
      </dialog>, document.body)}
    </div>
  );
}
