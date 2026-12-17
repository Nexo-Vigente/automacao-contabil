'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import contabilService from '@/services/contabilService';
import DocumentPreviewFrame from '@/components/DocumentPreviewFrame';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripChipButton, HubStripSep } from '@/components/EmpresaHub/HubStripControls';
import { notificarToast } from '@/components/Toast/Toast';
import './Comunicados.css';

const VISTAS = [
  { id: 'modelos', label: 'Modelos' },
  { id: 'rascunhos', label: 'Rascunhos' },
  { id: 'gerados', label: 'Gerados' },
];

const CONTEUDO_VAZIO = {
  titulo: 'Comunicado ao cliente',
  exibir_destinatario: true,
  blocos: [{ id: 'bloco-1', tipo: 'paragrafo', texto: 'Prezado(a),\n\nEscreva aqui o conteúdo do comunicado.' }],
};

function empresaId(item) { return item?.empresa_id || item?.id || ''; }
function empresaNome(item) { return item?.nome_fantasia || item?.razao_social || 'Empresa'; }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function novaId() { return `bloco-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; }
function formatarData(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}

function baixarBlob({ blob, filename }) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'comunicado.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ComunicadosPanel({ embedded = false, empresaIdFixo = null, cartao = null }) {
  const [vista, setVista] = useState('rascunhos');
  const [listas, setListas] = useState({ modelos: [], rascunhos: [], gerados: [] });
  const [empresas, setEmpresas] = useState([]);
  const [doc, setDoc] = useState(null);
  const [nome, setNome] = useState('');
  const [empresaSelecionada, setEmpresaSelecionada] = useState(String(empresaIdFixo || ''));
  const [competencia, setCompetencia] = useState('');
  const [conteudo, setConteudo] = useState(clone(CONTEUDO_VAZIO));
  const [indicadores, setIndicadores] = useState([]);
  const [preview, setPreview] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [erro, setErro] = useState('');
  const [instrucao, setInstrucao] = useState('');
  const [blocoAlvo, setBlocoAlvo] = useState('');
  const [chat, setChat] = useState([]);
  const previewSeq = useRef(0);

  const carregarLista = useCallback(async (tipo) => {
    const r = await contabilService.listarComunicados(tipo);
    setListas((prev) => ({ ...prev, [tipo]: r?.itens || [] }));
  }, []);

  useEffect(() => {
    let ativo = true;
    Promise.all([contabilService.getEmpresas(), ...VISTAS.map((v) => contabilService.listarComunicados(v.id))])
      .then(([emps, ...listasResp]) => {
        if (!ativo) return;
        setEmpresas(Array.isArray(emps) ? emps : (Array.isArray(emps?.empresas) ? emps.empresas : []));
        setListas(Object.fromEntries(VISTAS.map((v, i) => [v.id, listasResp[i]?.itens || []])));
      })
      .catch((e) => ativo && setErro(e.message || 'Não foi possível abrir a Central de Comunicados.'))
      .finally(() => ativo && setLoading(false));
    return () => { ativo = false; };
  }, []);

  useEffect(() => {
    if (empresaIdFixo) setEmpresaSelecionada(String(empresaIdFixo));
  }, [empresaIdFixo]);

  const payloadAtual = useMemo(() => ({
    nome: nome || 'Novo comunicado',
    empresa_id: empresaSelecionada || null,
    competencia: competencia || null,
    conteudo,
    indicadores,
  }), [nome, empresaSelecionada, competencia, conteudo, indicadores]);

  useEffect(() => {
    if (!conteudo?.blocos?.length) return undefined;
    const seq = ++previewSeq.current;
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      contabilService.previewComunicado(payloadAtual)
        .then((html) => { if (seq === previewSeq.current) setPreview(html); })
        .catch((e) => { if (seq === previewSeq.current) setErro(e.message); })
        .finally(() => { if (seq === previewSeq.current) setPreviewLoading(false); });
    }, 420);
    return () => clearTimeout(timer);
  }, [payloadAtual]);

  function aplicarDocumento(d) {
    setDoc(d);
    setNome(d?.nome || 'Novo comunicado');
    setEmpresaSelecionada(String(d?.empresa_id || empresaIdFixo || ''));
    setCompetencia(d?.competencia || '');
    setConteudo(clone(d?.conteudo || CONTEUDO_VAZIO));
    setIndicadores(clone(d?.indicadores || []));
    setChat([]);
    setBlocoAlvo('');
    setErro('');
  }

  async function abrirRascunho(id) {
    setBusy(`abrir-${id}`);
    try { aplicarDocumento(await contabilService.buscarComunicado(id)); }
    catch (e) { notificarToast(e.message || 'Não foi possível abrir o rascunho.', 'erro'); }
    finally { setBusy(''); }
  }

  async function novoComunicado() {
    setBusy('novo'); setErro('');
    try {
      const criado = await contabilService.criarComunicado({
        nome: 'Novo comunicado', empresa_id: empresaSelecionada || empresaIdFixo || null,
        conteudo: CONTEUDO_VAZIO,
      });
      aplicarDocumento(await contabilService.buscarComunicado(criado.id));
      await carregarLista('rascunhos');
      setVista('rascunhos');
      notificarToast('Novo comunicado criado.');
    } catch (e) { notificarToast(e.message || 'Não foi possível criar o comunicado.', 'erro'); }
    finally { setBusy(''); }
  }

  async function salvar() {
    if (!doc?.id) return novoComunicado();
    setBusy('salvar'); setErro('');
    try {
      const salvo = await contabilService.salvarComunicado(doc.id, payloadAtual);
      aplicarDocumento(await contabilService.buscarComunicado(salvo.id));
      await carregarLista('rascunhos');
      notificarToast('Rascunho salvo e nova versão registrada.');
    } catch (e) { notificarToast(e.message || 'Não foi possível salvar o rascunho.', 'erro'); }
    finally { setBusy(''); }
  }

  async function salvarModelo() {
    if (!doc?.id) { notificarToast('Salve o rascunho antes de criar um modelo.', 'erro'); return; }
    const modeloNome = window.prompt('Nome do modelo reutilizável:', nome || 'Modelo de comunicado');
    if (!modeloNome) return;
    setBusy('modelo'); setErro('');
    try {
      await contabilService.salvarComunicadoComoModelo(doc.id, { nome: modeloNome });
      await carregarLista('modelos');
      notificarToast('Modelo salvo. Ele pode ser aplicado a qualquer empresa deste escritório.');
    } catch (e) { notificarToast(e.message || 'Não foi possível salvar o modelo.', 'erro'); }
    finally { setBusy(''); }
  }

  async function aplicarModelo(modelo) {
    setBusy(`modelo-${modelo.id}`); setErro('');
    try {
      const criado = await contabilService.aplicarModeloComunicado(modelo.id, {
        empresa_id: empresaSelecionada || empresaIdFixo || null,
        nome: modelo.nome,
      });
      aplicarDocumento(await contabilService.buscarComunicado(criado.id));
      await carregarLista('rascunhos');
      setVista('rascunhos');
      notificarToast('Modelo aplicado em um novo rascunho.');
    } catch (e) { notificarToast(e.message || 'Não foi possível aplicar o modelo.', 'erro'); }
    finally { setBusy(''); }
  }

  async function duplicarModelo(modelo) {
    setBusy(`duplicar-${modelo.id}`);
    try {
      await contabilService.duplicarModeloComunicado(modelo.id);
      await carregarLista('modelos');
      notificarToast('Modelo duplicado.');
    }
    catch (e) { notificarToast(e.message || 'Não foi possível duplicar o modelo.', 'erro'); }
    finally { setBusy(''); }
  }

  async function restaurar(versaoId) {
    if (!doc?.id || !window.confirm('Restaurar esta versão como uma nova versão do rascunho?')) return;
    setBusy(`restaurar-${versaoId}`);
    try {
      await contabilService.restaurarVersaoComunicado(doc.id, versaoId);
      aplicarDocumento(await contabilService.buscarComunicado(doc.id));
      notificarToast('Versão restaurada sem apagar o histórico.');
    } catch (e) { notificarToast(e.message || 'Não foi possível restaurar a versão.', 'erro'); }
    finally { setBusy(''); }
  }

  async function gerarPdf() {
    if (!doc?.id) { notificarToast('Salve o rascunho antes de gerar o PDF.', 'erro'); return; }
    setBusy('pdf'); setErro('');
    try {
      await contabilService.salvarComunicado(doc.id, payloadAtual);
      const result = await contabilService.gerarPdfComunicado(doc.id);
      baixarBlob(result);
      await Promise.all([carregarLista('gerados'), carregarLista('rascunhos')]);
      notificarToast('PDF aprovado, gerado e registrado no histórico.');
    } catch (e) { notificarToast(e.message || 'Não foi possível gerar o PDF.', 'erro'); }
    finally { setBusy(''); }
  }

  async function pedirIa() {
    const pedido = instrucao.trim();
    if (!pedido) return;
    setBusy('ia'); setErro('');
    setChat((prev) => [...prev, { papel: 'user', texto: pedido }]);
    setInstrucao('');
    try {
      let comunicadoId = doc?.id;
      if (!comunicadoId) {
        const criado = await contabilService.criarComunicado(payloadAtual);
        comunicadoId = criado.id;
      } else {
        await contabilService.salvarComunicado(comunicadoId, payloadAtual);
      }
      const salvo = await contabilService.sugerirComunicadoIa(comunicadoId, {
        instrucao: pedido,
        bloco_id: blocoAlvo || null,
        pesquisar: !blocoAlvo,
      });
      const completo = await contabilService.buscarComunicado(salvo.id);
      aplicarDocumento(completo);
      setChat([
        { papel: 'user', texto: pedido },
        { papel: 'ia', texto: blocoAlvo ? 'Atualizei somente o trecho selecionado. Revise antes de gerar.' : 'Pesquisei a base legal e as fontes oficiais, preparei o rascunho e acrescentei as fontes. Revise antes de gerar.' },
      ]);
      await carregarLista('rascunhos');
    } catch (e) {
      notificarToast(e.message || 'Não foi possível concluir a edição com IA.', 'erro');
      setChat((prev) => [...prev, { papel: 'ia', texto: `Não consegui aplicar a alteração: ${e.message}` }]);
    } finally { setBusy(''); }
  }

  function alterarBloco(id, patch) {
    setConteudo((prev) => ({ ...prev, blocos: prev.blocos.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
  }
  function adicionarBloco(tipo) {
    const base = tipo === 'lista'
      ? { id: novaId(), tipo, titulo: 'Pontos importantes', itens: ['Novo item'] }
      : { id: novaId(), tipo, titulo: tipo === 'quadro' ? 'Resumo' : '', texto: '' };
    setConteudo((prev) => ({ ...prev, blocos: [...prev.blocos, base] }));
  }
  function removerBloco(id) {
    setConteudo((prev) => ({ ...prev, blocos: prev.blocos.length > 1 ? prev.blocos.filter((b) => b.id !== id) : prev.blocos }));
    if (blocoAlvo === id) setBlocoAlvo('');
  }
  function moverBloco(index, delta) {
    setConteudo((prev) => {
      const blocos = [...prev.blocos];
      const destino = index + delta;
      if (destino < 0 || destino >= blocos.length) return prev;
      [blocos[index], blocos[destino]] = [blocos[destino], blocos[index]];
      return { ...prev, blocos };
    });
  }
  function adicionarIndicador() {
    if (indicadores.length >= 20) return;
    const n = indicadores.length + 1;
    setIndicadores((prev) => [...prev, { chave: `indicador_${n}`, rotulo: `Indicador ${n}`, valor: '' }]);
  }
  function alterarIndicador(index, patch) {
    setIndicadores((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  const listaAtual = listas[vista] || [];
  const biblioteca = (
    <details className="comunicados__strip-menu">
      <summary className="eh-chip-btn">Biblioteca <b>{listaAtual.length}</b></summary>
      <div className="comunicados__strip-popover">
        <div className="comunicados__strip-tabs" role="tablist" aria-label="Biblioteca de comunicados">
          {VISTAS.map((v) => (
            <button key={v.id} type="button" role="tab" aria-selected={vista === v.id} className={vista === v.id ? 'on' : ''} onClick={() => setVista(v.id)}>
              {v.label}<b>{listas[v.id]?.length || 0}</b>
            </button>
          ))}
        </div>
        <div className="comunicados__strip-list">
          {!listaAtual.length ? <div className="comunicados__empty">Nenhum item por enquanto.</div> : listaAtual.map((item) => (
            <article key={`${vista}-${item.geracao_id || item.id}`} className={`comunicados__item${doc?.id === item.id ? ' on' : ''}`}>
              <button type="button" className="comunicados__item-main" onClick={() => vista === 'rascunhos' ? abrirRascunho(item.id) : vista === 'modelos' ? aplicarModelo(item) : contabilService.baixarPdfComunicadoGerado(item.geracao_id).then(baixarBlob).catch((e) => notificarToast(e.message || 'Não foi possível baixar o PDF.', 'erro'))}>
                <strong>{item.nome || item.nome_arquivo}</strong>
                <span>{item.nome_fantasia || item.razao_social || (vista === 'modelos' ? 'Modelo do escritório' : 'Sem empresa')} · {formatarData(item.atualizado_em || item.gerado_em)}</span>
              </button>
              {vista === 'modelos' && <button type="button" className="comunicados__item-action" onClick={() => duplicarModelo(item)} disabled={!!busy}>Duplicar</button>}
            </article>
          ))}
        </div>
      </div>
    </details>
  );

  const stripLeading = (
    <div className="comunicados__strip-leading">
      {biblioteca}
      <input className="ui-input comunicados__strip-name" aria-label="Nome do comunicado" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome do comunicado" />
      <select className="ui-input comunicados__strip-company" aria-label="Empresa" value={empresaSelecionada} onChange={(e) => setEmpresaSelecionada(e.target.value)}>
        <option value="">Modelo sem empresa</option>
        {empresas.map((e) => <option key={empresaId(e)} value={empresaId(e)}>{empresaNome(e)}</option>)}
      </select>
      <input className="ui-input comunicados__strip-month" type="month" aria-label="Competência" value={competencia} onChange={(e) => setCompetencia(e.target.value)} />
    </div>
  );

  const stripTrailing = (
    <div className="comunicados__strip-actions">
      <details className="comunicados__strip-menu comunicados__strip-menu--actions">
        <summary className="eh-chip-btn">+ Bloco</summary>
        <div className="comunicados__strip-popover">
          <button type="button" onClick={() => adicionarBloco('paragrafo')}>Texto</button>
          <button type="button" onClick={() => adicionarBloco('lista')}>Lista</button>
          <button type="button" onClick={() => adicionarBloco('destaque')}>Destaque</button>
          <button type="button" onClick={() => adicionarBloco('quadro')}>Quadro</button>
        </div>
      </details>
      <HubStripChipButton onClick={salvar} disabled={!!busy}>{busy === 'salvar' ? 'Salvando…' : 'Salvar'}</HubStripChipButton>
      <HubStripChipButton onClick={salvarModelo} disabled={!!busy}>Criar modelo</HubStripChipButton>
      <HubStripChipButton gold active onClick={gerarPdf} disabled={!!busy}>{busy === 'pdf' ? 'Gerando…' : 'Gerar PDF'}</HubStripChipButton>
      <HubStripSep />
      <HubStripChipButton gold onClick={novoComunicado} disabled={!!busy}>{busy === 'novo' ? 'Criando…' : '+ Novo'}</HubStripChipButton>
    </div>
  );

  useRegisterHubModuleStrip(embedded, stripLeading, stripTrailing);

  if (loading) return <HubLoadingCentro text="Carregando Central de Comunicados…" />;

  return (
    <section className={`comunicados${embedded ? ' comunicados--embedded' : ''}`}>
      {!embedded && <header className="comunicados__strip">{stripLeading}{stripTrailing}</header>}

      {erro && <div className="comunicados__notice is-error">{erro}<button type="button" onClick={() => setErro('')}>×</button></div>}

      <div className="comunicados__layout">
        <main className="comunicados__workspace">
          <div className="comunicados__desk">
            <div className="comunicados__compose">
              <label className="comunicados__field"><span>Título no documento</span><input value={conteudo.titulo} onChange={(e) => setConteudo((p) => ({ ...p, titulo: e.target.value }))} /></label>
              <label className="comunicados__recipient-option">
                <input type="checkbox" checked={conteudo.exibir_destinatario !== false} onChange={(e) => setConteudo((p) => ({ ...p, exibir_destinatario: e.target.checked }))} />
                <span>Mostrar destinatário no documento</span>
              </label>
              <div className="comunicados__variables"><span>Variáveis:</span><code>{'{{empresa.razao_social}}'}</code><code>{'{{competencia}}'}</code>{indicadores.map((i, index) => <code key={`${i.chave}-${index}`}>{`{{indicador.${i.chave}}}`}</code>)}</div>
              <details className="comunicados__indicators">
                <summary>Indicadores selecionados ({indicadores.length})</summary>
                <p>Inclua somente dados estruturados que devem aparecer no texto ou seguir para a IA.</p>
                {indicadores.map((item, index) => (
                  <div key={`indicador-${index}`}>
                    <input aria-label={`Chave do indicador ${index + 1}`} value={item.chave} onChange={(e) => alterarIndicador(index, { chave: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 60) })} placeholder="chave_segura" />
                    <input aria-label={`Rótulo do indicador ${index + 1}`} value={item.rotulo} onChange={(e) => alterarIndicador(index, { rotulo: e.target.value })} placeholder="Rótulo" />
                    <input aria-label={`Valor do indicador ${index + 1}`} value={item.valor} onChange={(e) => alterarIndicador(index, { valor: e.target.value })} placeholder="Valor estruturado" />
                    <button type="button" onClick={() => setIndicadores((prev) => prev.filter((_, i) => i !== index))}>Remover</button>
                  </div>
                ))}
                <button type="button" onClick={adicionarIndicador} disabled={indicadores.length >= 20}>+ Selecionar indicador</button>
              </details>
              <div className="comunicados__blocks">
                {conteudo.blocos.map((b, index) => (
                  <div key={b.id} className={`comunicados__block comunicados__block--${b.tipo}${blocoAlvo === b.id ? ' is-target' : ''}`}>
                    <div className="comunicados__block-head"><span>{b.tipo}</span><div><button type="button" onClick={() => moverBloco(index, -1)} aria-label="Mover acima">↑</button><button type="button" onClick={() => moverBloco(index, 1)} aria-label="Mover abaixo">↓</button>{b.tipo !== 'fontes' && <button type="button" onClick={() => setBlocoAlvo(blocoAlvo === b.id ? '' : b.id)}>{blocoAlvo === b.id ? 'IA neste trecho ✓' : 'IA neste trecho'}</button>}<button type="button" onClick={() => removerBloco(b.id)} aria-label="Remover bloco">×</button></div></div>
                    {(b.tipo === 'lista' || b.tipo === 'quadro' || b.tipo === 'fontes') && <input value={b.titulo || ''} onChange={(e) => alterarBloco(b.id, { titulo: e.target.value })} placeholder="Título opcional" disabled={b.tipo === 'fontes'} />}
                    {(b.tipo === 'lista' || b.tipo === 'fontes') ? <textarea value={(b.itens || []).join('\n')} onChange={(e) => alterarBloco(b.id, { itens: e.target.value.split('\n') })} placeholder={b.tipo === 'fontes' ? 'Uma fonte legal por linha' : 'Um item por linha'} /> : <textarea value={b.texto || ''} onChange={(e) => alterarBloco(b.id, { texto: e.target.value })} placeholder="Escreva livremente…" />}
                  </div>
                ))}
              </div>

              <section className="comunicados__chat">
                <div className="comunicados__chat-head"><strong>Assistente de texto</strong><span>{blocoAlvo ? 'Altera apenas o trecho selecionado' : 'Pesquisa leis e fontes oficiais e preenche o documento'}</span></div>
                {!!chat.length && <div className="comunicados__messages">{chat.map((m, i) => <p key={`${m.papel}-${i}`} className={m.papel}>{m.texto}</p>)}</div>}
                <textarea value={instrucao} onChange={(e) => setInstrucao(e.target.value)} placeholder={blocoAlvo ? 'Ex.: deixe este trecho mais acolhedor, sem alterar datas ou valores…' : 'Ex.: crie um comunicado sobre a opção do Simples Nacional pelo regime híbrido. Pesquise a legislação vigente, explique efeitos, cuidados e prazos…'} maxLength={2000} />
                <div><small>{blocoAlvo ? 'Edição localizada; revisão humana obrigatória.' : 'A pesquisa usa base legal local e fontes oficiais na internet. Revisão humana obrigatória.'}</small><button type="button" className="ui-btn-primary" onClick={pedirIa} disabled={busy === 'ia'}>{busy === 'ia' ? (blocoAlvo ? 'Escrevendo…' : 'Pesquisando leis…') : (blocoAlvo ? 'Aplicar com IA' : 'Pesquisar e criar')}</button></div>
              </section>

              {!!doc?.versoes?.length && <details className="comunicados__versions"><summary>Histórico de versões ({doc.versoes.length})</summary>{doc.versoes.map((v) => <div key={v.id}><span>v{v.versao} · {v.origem} · {formatarData(v.criado_em)}</span><button type="button" onClick={() => restaurar(v.id)} disabled={v.versao === doc.versao_atual || !!busy}>Restaurar</button></div>)}</details>}
            </div>

            <div className="comunicados__preview">
              <div className="comunicados__preview-head"><strong>Preview do PDF</strong><span>{previewLoading ? 'Atualizando…' : 'Atualizado automaticamente'}</span></div>
              {preview ? <DocumentPreviewFrame html={preview} className="comunicados__frame" /> : <div className="comunicados__preview-empty">O preview aparece aqui.</div>}
            </div>
          </div>
        </main>
      </div>
    </section>
  );
}
