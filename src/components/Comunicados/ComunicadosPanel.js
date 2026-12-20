'use client';

import { useEffect, useState } from 'react';
import contabilService from '@/services/contabilService';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import DocumentPreviewFrame from '@/components/DocumentPreviewFrame';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import { notificarToast } from '@/components/Toast/Toast';
import './Comunicados.css';

function modeloSimples({ conteudo }) {
  return conteudo?.exibir_destinatario === false && conteudo.blocos?.length === 1
    && conteudo.blocos[0].tipo === 'paragrafo' && conteudo.titulo.length <= 160;
}

function Previa({ titulo, texto }) {
  const [html, setHtml] = useState('');
  const [erro, setErro] = useState('');
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let ativo = true;
    const timer = setTimeout(async () => {
      try {
        const resultado = await contabilService.previewComunicado({
          conteudo: { titulo: titulo.trim(), exibir_destinatario: false, blocos: [{ tipo: 'paragrafo', texto }] },
        });
        if (ativo) { setHtml(resultado); setErro(''); }
      } catch (e) {
        if (ativo) setErro(e.message || 'Não foi possível abrir a prévia.');
      }
    }, 420);
    return () => { ativo = false; clearTimeout(timer); };
  }, [titulo, texto, tentativa]);

  return (
    <aside className="comunicados__previa">
      <strong>Prévia</strong>
      {erro ? (
        <div role="alert">{erro} <HubStripChipButton onClick={() => setTentativa(tentativa + 1)}>Tentar novamente</HubStripChipButton></div>
      ) : <DocumentPreviewFrame html={html} title="Prévia do comunicado" className="comunicados__frame" fitToWidth />}
    </aside>
  );
}

export default function ComunicadosPanel({ embedded = false }) {
  const [modelos, setModelos] = useState([]);
  const [modelo, setModelo] = useState(null);
  const [destino, setDestino] = useState(null);
  const [titulo, setTitulo] = useState('');
  const [texto, setTexto] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const alterado = titulo !== (modelo?.conteudo.titulo ?? '') || texto !== (modelo?.conteudo.blocos[0].texto ?? '');

  useEffect(() => {
    let ativo = true;
    contabilService.listarComunicados('modelos')
      .then(({ itens }) => { if (ativo) setModelos(itens.filter(modeloSimples)); })
      .catch((e) => { if (ativo) notificarToast(e.message || 'Não foi possível carregar os modelos.', 'erro'); })
      .finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, []);

  function abrir(item) {
    setModelo(item);
    setTitulo(item?.conteudo.titulo ?? '');
    setTexto(item?.conteudo.blocos[0].texto ?? '');
    setDestino(null);
  }

  function selecionar(id) {
    if (alterado) { setDestino(id); return; }
    abrir(modelos.find((item) => String(item.id) === id) ?? null);
  }

  const podeSalvar = !carregando && !salvando && alterado && titulo.trim() && texto.trim();
  async function salvar() {
    if (!podeSalvar) return;
    setSalvando(true);
    try {
      const salvo = await contabilService.gravarModeloComunicado(modelo?.id, {
        titulo: titulo.trim(), texto, atualizado_em: modelo?.atualizado_em,
      });
      setModelos((lista) => [salvo, ...lista.filter((item) => item.id !== salvo.id)]);
      abrir(salvo);
      notificarToast('Modelo salvo.');
    } catch (e) {
      notificarToast(e.message || 'Não foi possível salvar o modelo.', 'erro');
    } finally { setSalvando(false); }
  }

  const seletor = (
    <select className="ui-input comunicados__modelo" aria-label="Modelo" value={modelo?.id ?? ''}
      disabled={carregando || salvando} onChange={(e) => selecionar(e.target.value)}>
      <option value="">Novo modelo</option>
      {modelos.map((item) => <option key={item.id} value={item.id}>{item.nome}</option>)}
    </select>
  );
  const acao = (
    <HubStripChipButton active className="comunicados__salvar" disabled={!podeSalvar} onClick={salvar}>
      {salvando ? 'Salvando…' : 'Salvar modelo'}
    </HubStripChipButton>
  );
  useRegisterHubModuleStrip(embedded, seletor, acao);

  if (carregando) return <HubLoadingCentro text="Carregando modelos…" />;
  return (
    <section className="comunicados">
      {!embedded && <header className="comunicados__strip">{seletor}{acao}</header>}
      <div className="comunicados__layout">
        <div className="comunicados__editor">
          <label>Título
            <input className="ui-input" value={titulo} disabled={salvando} maxLength={160}
              placeholder="Título do comunicado" onChange={(e) => setTitulo(e.target.value)} />
          </label>
          <label>Parágrafo
            <textarea className="ui-input" value={texto} disabled={salvando} maxLength={12000}
              placeholder="Escreva o comunicado" onChange={(e) => setTexto(e.target.value)} />
          </label>
        </div>
        <Previa key={modelo?.id ?? 'novo'} titulo={titulo} texto={texto} />
      </div>
      <ConfirmModal open={destino !== null} title="Descartar alterações?"
        message="Ao trocar de modelo, você perde o texto que ainda não salvou."
        confirmLabel="Descartar" onCancel={() => setDestino(null)}
        onConfirm={() => abrir(modelos.find((item) => String(item.id) === destino) ?? null)} />
    </section>
  );
}
