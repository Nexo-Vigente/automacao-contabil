'use client';

/**
 * Revisão da importação XML (#1544/#1545) — telas E4 Revisar, E5 Gravando, E6 Resultado e E7 Retomar.
 * Mapa das telas e de cada botão: docs/mockups/importacao-xml-fluxo.html.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';

const POR_PAGINA = 20;
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const valor = (centavos) => moeda.format((centavos || 0) / 100);
const soma = (notas, campo) => notas.reduce((n, nota) => n + (nota[campo] || 0), 0);
const periodo = (comp) => (comp ? `${String(comp).slice(4, 6)}/${String(comp).slice(0, 4)}` : '—');
const qtd = (n) => Number(n || 0).toLocaleString('pt-BR');
const cnpj = (d) => (d && /^\d{14}$/.test(d) ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d);

const ORIGEM = { nfe: 'NF-e', nfce: 'NFC-e', sat: 'CF-e SAT', xml: 'NFS-e' };
const EVENTO = {
  110111: 'Cancelamento', 110110: 'Carta de correção', 110112: 'Encerramento', 210200: 'Confirmação da operação',
  210210: 'Ciência da operação', 210220: 'Desconhecimento da operação', 210240: 'Operação não realizada',
  610600: 'Frete (CT-e) da nota', 610601: 'Frete (CT-e) cancelado', 610614: 'Frete (CT-e) da nota',
};
const ERRO = {
  XML_MALFORMADO: 'O XML está quebrado e não pôde ser lido.',
  XML_VALIDO_NAO_SUPORTADO: 'É um XML, mas não é nota nem evento fiscal reconhecido.',
  FORMATO_NAO_SUPORTADO: 'Formato de arquivo não reconhecido como nota fiscal.',
  IDENTIFICACAO_AUSENTE: 'Não foi possível identificar o tipo do arquivo.',
  ARQUIVO_VAZIO: 'Arquivo vazio.',
  ARQUIVO_ILEGIVEL: 'Arquivo ilegível.',
  CONTEUDO_NAO_XML: 'O conteúdo não é XML.',
  DOCUMENTO_NORMALIZACAO_FALHOU: 'A nota foi reconhecida, mas um campo obrigatório não pôde ser lido.',
  EVENTO_NORMALIZACAO_FALHOU: 'O evento foi reconhecido, mas não pôde ser lido.',
  CONTEUDO_SUPORTADO_NAO_EXTRAIDO: 'O arquivo não trouxe nenhuma nota nem evento.',
  ARQUIVO_NORMALIZACAO_FALHOU: 'Falha ao ler o arquivo.',
  EVENTO_SEM_DOCUMENTO_ALVO: 'Cancelamento de uma nota que não veio neste envio.',
  MODELO_NFE_AUSENTE_OU_NAO_SUPORTADO: 'Modelo de NF-e não suportado.',
  TIPO_FS_NAO_SUPORTADO: 'Tipo de NF-e não suportado.',
  ZIP_CORROMPIDO: 'Arquivo compactado corrompido.',
};
const MOTIVO = {
  CFOP_SEM_CLASSIFICACAO_SEGURA: (m) => `CFOP ${m.cfop || 'indefinido'}: o CFOP sozinho não diz se é venda. Confirme se gera receita.`,
  EMPRESA_NAO_IDENTIFICADA_NOS_PARTICIPANTES: () => 'O CNPJ desta empresa não aparece como emitente nem como destinatário. Provavelmente é nota de outra empresa.',
  ESTADO_DOCUMENTAL_PENDENTE: () => 'A situação da nota (ativa ou cancelada) não foi confirmada.',
  COMPETENCIA_DOCUMENTAL_AUSENTE: () => 'A competência não foi identificada no XML.',
  ITENS_FISCAIS_AUSENTES: () => 'A nota não traz os itens, então não dá para saber o que foi vendido.',
  EVENTO_CANCELAMENTO_SEM_PROVA: () => 'Há um cancelamento desta nota sem protocolo de homologação. Ela não entra como ativa.',
  REFERENCIA_SEM_DOCUMENTO_ALVO: (m) => `Ela referencia a nota ${m.referencia || ''}, que não está no envio nem no faturamento.`,
  VENDA_ENTREGA_FUTURA_SEM_VINCULO: () => 'Venda para entrega futura sem a nota vinculada.',
  MODELO_SEM_REGRA_DE_RECEITA: () => 'Modelo de documento sem regra de receita definida.',
};
const REGRA = {
  CFOP_COM_RECEITA_DE_COMERCIO: 'venda de mercadoria',
  SERVICO_EMITIDO_ATIVO: 'serviço prestado',
  CFOP_DOCUMENTADO_SEM_RECEITA: 'CFOP que não é venda (remessa, devolução, bonificação…)',
  DEVOLUCAO_DE_VENDA_EMITIDA_POR_CFOP: 'devolução',
  DEVOLUCAO_DE_VENDA_RECEBIDA_COM_VINCULO: 'devolução recebida, abate a venda original',
  NF_E_DE_ENTRADA_SEM_RECEITA: 'nota de entrada',
  DOCUMENTO_TOMADO_SEM_IMPACTO_NO_FATURAMENTO: 'compra, não soma na receita',
  OPERACAO_ENTRE_ESTABELECIMENTOS_DA_EMPRESA: 'entre estabelecimentos da própria empresa',
  VALOR_DOCUMENTAL_ZERO: 'valor zero',
  DOCUMENTO_CANCELADO: 'cancelada',
  DOCUMENTO_SUBSTITUIDO: 'substituída por outra nota',
  RECEITA_CONFIRMADA_EM_REVISAO_XML: 'receita confirmada por você',
  SEM_RECEITA_CONFIRMADO_EM_REVISAO_XML: 'sem receita, confirmado por você',
};

function motivoTexto(m) {
  const f = MOTIVO[m.codigo];
  return f ? f(m) : (m.detalhe || m.codigo);
}

function participante(doc, { empresaCnpj, origem }) {
  if (doc && empresaCnpj && doc === empresaCnpj) return 'esta empresa';
  if (doc === 'CPF') return 'consumidor (CPF)';
  if (!doc) return origem === 'nfce' || origem === 'sat' ? 'consumidor' : '—';
  return cnpj(doc);
}

/** Destino da nota em palavras + etiqueta. */
function destino(n, decisao) {
  if (n.descartada) return ['neutral', 'Tirada desta importação', null];
  if (n.situacao === 'cancelada') return ['neutral', 'Cancelada', 'não soma'];
  if ((n.servico || 0) + (n.comercio || 0) < 0) return ['neutral', 'Abate da receita', `${valor(-(n.servico + n.comercio))} · ${REGRA[n.regra] || 'devolução'}`];
  if (n.sentido === 'tomada') return ['neutral', 'Tomada', REGRA[n.regra] || 'compra, não soma na receita'];
  if (decisao?.destino === 'receita') return ['ok', 'Receita · Comércio', 'decisão sua'];
  if (decisao?.destino === 'sem_receita') return ['neutral', 'Sem receita', 'decisão sua · fica só na contabilidade'];
  if (n.motivos?.length) return ['warn', 'Precisa de você', null];
  if (n.servico > 0) return ['ok', 'Receita · Serviço', REGRA[n.regra] || null];
  if (n.comercio > 0) return ['ok', 'Receita · Comércio', REGRA[n.regra] || null];
  return ['neutral', 'Sem receita', REGRA[n.regra] || (n.regra ? n.regra.toLowerCase().replaceAll('_', ' ') : 'fica só na contabilidade')];
}

/** Cor do valor: verde receita, azul tomada, vermelho cancelada, laranja pendente. */
function corDoDestino(n, rotulo) {
  if (rotulo === 'Cancelada') return 'cancelada';
  if (rotulo === 'Precisa de você') return 'pendente';
  if (rotulo === 'Tomada' || rotulo === 'Abate da receita') return 'tomada';
  if (rotulo.startsWith('Receita')) return 'receita';
  return undefined;
}

function Paginador({ pagina, total, onPagina }) {
  const paginas = Math.ceil(total / POR_PAGINA);
  if (paginas <= 1) return null;
  return (
    <div className="fat-xml-stage__pagination">
      <button type="button" className="fis-btn fis-btn--ghost" disabled={!pagina} onClick={() => onPagina(pagina - 1)}>Anterior</button>
      <span aria-live="polite">{pagina + 1} de {paginas}</span>
      <button type="button" className="fis-btn fis-btn--ghost" disabled={pagina + 1 >= paginas} onClick={() => onPagina(pagina + 1)}>Próxima</button>
    </div>
  );
}

function Etiqueta({ tipo, children }) {
  return <span className={`fat-xml-review__tag fat-xml-review__tag--${tipo}`}>{children}</span>;
}

export default function FaturamentoRevisaoXml({
  revisao, modo = 'revisar', onModo, onGravar, ocupado, erro, errosLocais = [], empresaCnpj,
  onFechar, onImportarMais, onHistorico,
}) {
  const [fora, setFora] = useState(() => new Set());
  const [decisoes, setDecisoes] = useState({});
  const [errosTirar, setErrosTirar] = useState(() => new Set());
  const [aba, setAba] = useState('gravar');
  const [pagina, setPagina] = useState(0);
  const [busca, setBusca] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const pedidoRef = useRef(null);
  const topoRef = useRef(null);

  useEffect(() => {
    if (erro || ocupado || modo === 'resultado') topoRef.current?.scrollIntoView?.({ block: 'start' });
  }, [erro, ocupado, modo]);
  useEffect(() => { setPagina(0); }, [aba, busca]);

  const oc = revisao.ocorrencias || {};
  const notas = revisao.notas;
  const ctx = { empresaCnpj };

  const calc = useMemo(() => {
    const abertas = notas.filter((n) => !n.gravada && !n.descartada && !n.jaNoFaturamento);
    const pendentes = abertas.filter((n) => n.motivos?.length);
    const decisaoValida = (id) => {
      const d = decisoes[id];
      return Boolean(d?.destino && d.justificativa?.trim());
    };
    const vinculosTirar = new Set(pendentes.filter((n) => decisaoValida(n.id) && decisoes[n.id].destino === 'tirar').map((n) => n.vinculo));
    const vinculosBloqueados = new Set(pendentes.filter((n) => !decisaoValida(n.id)).map((n) => n.vinculo));
    const tirar = abertas.filter((n) => vinculosTirar.has(n.vinculo));
    const prontas = abertas.filter((n) => !vinculosBloqueados.has(n.vinculo) && !vinculosTirar.has(n.vinculo));
    const selecionadas = prontas.filter((n) => !fora.has(n.vinculo));
    const errosServidor = (oc.erros || []).map((e) => ({ ...e, origemErro: 'servidor' }));
    const errosAbertos = errosServidor.filter((e) => !e.tiradoEm);
    const receitaSel = soma(selecionadas, 'servico') + soma(selecionadas, 'comercio')
      + soma(selecionadas.filter((n) => decisoes[n.id]?.destino === 'receita'), 'baseRevisao');
    return { abertas, pendentes, tirar, prontas, selecionadas, errosServidor, errosAbertos, receitaSel, vinculosBloqueados };
  }, [notas, decisoes, fora, oc.erros]);

  const { pendentes, tirar, prontas, selecionadas, errosServidor, errosAbertos, receitaSel, vinculosBloqueados } = calc;
  const aguardando = pendentes.filter((n) => !tirar.includes(n) && !selecionadas.includes(n));

  // ——— A conta dos arquivos (sempre fecha; revisões antigas usam a contagem que existir) ———
  const conta = oc.conta || {
    nota: notas.length, copia: oc.representacoesConsolidadas || 0, evento: (oc.somenteEventos || []).length,
    erro: errosServidor.length, outro: 0,
  };
  const somaConta = Object.values(conta).reduce((a, b) => a + b, 0);

  // ——— As notas, por classificação (a revisão inteira) ———
  const vivas = notas.filter((n) => !n.descartada);
  const ativasEmitidas = vivas.filter((n) => n.sentido !== 'tomada' && n.situacao !== 'cancelada' && !n.motivos?.length);
  const comReceita = ativasEmitidas.filter((n) => n.servico + n.comercio > 0);
  const semReceita = ativasEmitidas.filter((n) => !(n.servico + n.comercio > 0));
  const tomadas = vivas.filter((n) => n.sentido === 'tomada' && n.situacao !== 'cancelada');
  const canceladas = vivas.filter((n) => n.situacao === 'cancelada');
  const pendTodas = vivas.filter((n) => n.motivos?.length && !n.gravada);
  const competencias = [...new Set(vivas.map((n) => n.competencia).filter(Boolean))].sort();
  const parciais = revisao.competenciasParciais || [];

  // ——— Lista D ———
  const gravadas = notas.filter((n) => n.gravada);
  const tiradas = notas.filter((n) => n.descartada);
  const jaEstavam = notas.filter((n) => n.jaNoFaturamento);
  const errosTodos = [...errosServidor, ...errosLocais.map((e, i) => ({ id: `local-${i}`, ...e, origemErro: 'local' }))];
  const abas = [
    modo === 'revisar' && ['gravar', 'Vai gravar', prontas.length],
    ['gravadas', 'Gravadas', gravadas.length],
    ['avisos', 'Avisos (não são notas)', (oc.somenteEventos || []).length],
    ['copias', 'Cópias', (oc.copias || []).length || conta.copia],
    ['erros', 'Com erro', errosTodos.length],
    ['tiradas', 'Tiradas', tiradas.length],
    ['ja', 'Já estavam no faturamento', jaEstavam.length],
  ].filter((a) => a && (a[0] === 'gravar' || a[2] > 0));
  const abaAtual = abas.some((a) => a[0] === aba) ? aba : abas[0]?.[0];

  const termo = busca.trim().toLowerCase();
  const filtra = (lista, campos) => (termo ? lista.filter((x) => campos(x).join(' ').toLowerCase().includes(termo)) : lista);
  const camposNota = (n) => [n.numero, n.arquivo, n.chave, n.emitente, n.destinatario];
  const listas = {
    gravar: filtra(prontas, camposNota), gravadas: filtra(gravadas, camposNota), tiradas: filtra(tiradas, camposNota),
    ja: filtra(jaEstavam, camposNota),
    avisos: filtra(oc.somenteEventos || [], (e) => [e.arquivo, e.numero, e.chave, e.emitente]),
    copias: filtra(oc.copias || [], (c) => [c.arquivo, c.igualA, c.numero]),
    erros: filtra(errosTodos, (e) => [e.arquivo, e.codigo, e.motivo]),
  };
  const lista = listas[abaAtual] || [];
  const naPagina = lista.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);

  const nGravar = modo === 'revisar' ? selecionadas.length : 0;
  const nTirar = tirar.length + errosTirar.size;

  function alternar(vinculos, marcar) {
    pedidoRef.current = null;
    setFora((anterior) => {
      const novo = new Set(anterior);
      for (const v of vinculos) { if (marcar) novo.delete(v); else novo.add(v); }
      return novo;
    });
  }
  function decidir(id, mudanca) {
    pedidoRef.current = null;
    setDecisoes((atual) => ({ ...atual, [id]: { ...atual[id], ...mudanca } }));
  }
  function alternarErro(id) {
    pedidoRef.current = null;
    setErrosTirar((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id); else novo.add(id);
      return novo;
    });
  }

  async function aplicar() {
    setConfirmar(false);
    pedidoRef.current ||= crypto.randomUUID();
    const ok = await onGravar({
      pedido: pedidoRef.current,
      selecionadas: selecionadas.map((n) => n.id),
      decisoes: selecionadas.filter((n) => n.motivos?.length).map((n) => ({ id: n.id, ...decisoes[n.id] })),
      descartar: {
        notas: tirar.map((n) => {
          const dona = pendentes.find((p) => p.vinculo === n.vinculo && decisoes[p.id]?.destino === 'tirar');
          return { id: n.id, justificativa: decisoes[dona?.id]?.justificativa?.trim() || '' };
        }),
        erros: [...errosTirar],
      },
    });
    if (ok) {
      setDecisoes({});
      setErrosTirar(new Set());
      setFora(new Set());
      pedidoRef.current = null;
    }
  }

  const rotuloBotao = ocupado ? 'Gravando…'
    : nGravar && nTirar ? `Gravar ${qtd(nGravar)} e tirar ${qtd(nTirar)}`
      : nGravar ? `Gravar ${qtd(nGravar)} nota${nGravar === 1 ? '' : 's'}`
        : nTirar ? `Tirar ${qtd(nTirar)} da importação` : 'Nada para gravar';

  // ——— Linhas ———
  function linhaNota(n, comCheck) {
    const [tipo, rotulo, porque] = destino(n, decisoes[n.id]);
    return (
      <tr key={n.id}>
        {comCheck && (
          <td><input type="checkbox" checked={!fora.has(n.vinculo)} disabled={ocupado}
            aria-label={`Gravar nota ${n.numero || n.arquivo}`} onChange={(e) => alternar([n.vinculo], e.target.checked)} /></td>
        )}
        <td title={n.arquivo}>{ORIGEM[n.origem] || 'Nota'} {n.numero || '—'}</td>
        <td>{periodo(n.competencia)}</td>
        <td>{participante(n.emitente, { ...ctx, origem: n.origem })} → {participante(n.destinatario, { ...ctx, origem: n.origem })}</td>
        <td>{(n.cfops || []).join(', ') || '—'}</td>
        <td className="fat-xml-review__num" data-cor={corDoDestino(n, rotulo)}>{valor(n.valor)}</td>
        <td><Etiqueta tipo={tipo}>{rotulo}</Etiqueta>{porque ? <small> {porque}</small> : null}</td>
      </tr>
    );
  }
  const cabecaNota = (comCheck) => (
    <tr>
      {comCheck && (
        <th><input type="checkbox" aria-label="Marcar ou desmarcar todas as notas desta aba, inclusive as fora da busca"
          checked={prontas.length > 0 && selecionadas.length === prontas.length} disabled={ocupado || !prontas.length}
          onChange={(e) => alternar(prontas.map((n) => n.vinculo), e.target.checked)} /></th>
      )}
      <th>Nota</th><th>Competência</th><th>Emitente → Destinatário</th><th>CFOP</th><th className="fat-xml-review__num">Valor</th><th>Destino e porquê</th>
    </tr>
  );

  function tabela() {
    if (!lista.length) return <p className="fat-xml-review__vazio">{termo ? 'Nada encontrado nesta aba.' : 'Nada nesta aba.'}</p>;
    if (['gravar', 'gravadas', 'tiradas', 'ja'].includes(abaAtual)) {
      const comCheck = abaAtual === 'gravar';
      return (
        <table className="fis-table fis-table--compact">
          <thead>{cabecaNota(comCheck)}</thead>
          <tbody>{naPagina.map((n) => linhaNota(n, comCheck))}</tbody>
        </table>
      );
    }
    if (abaAtual === 'avisos') {
      return (
        <table className="fis-table fis-table--compact">
          <thead><tr><th>Aviso</th><th>Nota</th><th>Emitente da nota</th><th>Situação da nota</th><th>Efeito</th></tr></thead>
          <tbody>{naPagina.map((e, i) => {
            const cancelamento = e.codigo === '110111' || e.tipo === 'cancelamento';
            const situacao = e.noFaturamento ? `no faturamento (${e.noFaturamento})`
              : e.resultado === 'aplicado' || e.resultado === 'sem_efeito' ? 'neste envio'
                : notas.some((n) => n.numero && n.numero === e.numero && !n.gravada) ? 'aguardando nesta revisão'
                  : 'não está no faturamento';
            return (
              <tr key={`${e.arquivo}-${i}`}>
                <td title={e.arquivo}>{EVENTO[e.codigo] || (e.codigo ? `Evento ${e.codigo}` : 'Evento')}</td>
                <td>{e.numero || '—'}</td>
                <td>{participante(e.emitente, ctx)}</td>
                <td>{situacao}</td>
                <td>{cancelamento ? (e.resultado === 'aplicado' ? 'Cancelamento aplicado à nota' : 'Confira o cancelamento') : 'Não altera o faturamento'}</td>
              </tr>
            );
          })}</tbody>
        </table>
      );
    }
    if (abaAtual === 'copias') {
      if (!(oc.copias || []).length) return <p className="fat-xml-review__vazio">{qtd(conta.copia)} arquivo(s) traziam uma nota que já estava em outro arquivo do envio. Cada nota entrou uma vez só.</p>;
      return (
        <table className="fis-table fis-table--compact">
          <thead><tr><th>Arquivo</th><th>Mesma nota que</th><th>Nota</th></tr></thead>
          <tbody>{naPagina.map((c, i) => <tr key={`${c.arquivo}-${i}`}><td>{c.arquivo}</td><td>{c.igualA}</td><td>{c.numero || '—'}</td></tr>)}</tbody>
        </table>
      );
    }
    return (
      <table className="fis-table fis-table--compact">
        <thead><tr><th>Arquivo</th><th>Motivo</th><th>Situação</th></tr></thead>
        <tbody>{naPagina.map((e) => (
          <tr key={e.id}>
            <td>{e.arquivo || '—'}</td>
            <td>{e.motivo || ERRO[e.codigo] || e.detalhe || e.codigo}{e.chave ? <small> · nota {e.numero || e.chave.slice(25, 34).replace(/^0+/, '')}{e.noFaturamento ? `, no faturamento (${e.noFaturamento})` : ', fora do faturamento'}</small> : null}</td>
            <td>{e.origemErro === 'local' ? 'Não foi enviado' : e.tiradoEm ? 'Tirado desta importação' : errosTirar.has(e.id) ? 'Será tirado' : 'Aguardando você'}</td>
          </tr>
        ))}</tbody>
      </table>
    );
  }

  // ——— E5 Gravando ———
  if (ocupado && modo !== 'resultado') {
    return (
      <>
        <div className="fat-modal__body ui-scroll-y fat-xml-stage__body">
          <div ref={topoRef} className="fat-import-gravando" role="status" aria-live="polite">
            <h3 className="fat-xml-stage__title">{nGravar ? `Gravando ${qtd(nGravar)} nota${nGravar === 1 ? '' : 's'} no faturamento…` : 'Aplicando suas decisões…'}</h3>
            <div className="fat-progress__track fat-import-gravando__track"><div className="fat-progress__bar fat-progress__bar--indeterminate" /></div>
            <p className="fat-import-gravando__file">Gravação única: se algo falhar, nada é gravado e a revisão continua igual.</p>
          </div>
        </div>
        <div className="fat-modal__footer fat-preview-actions fat-xml-review__actions">
          <span>Não feche esta aba</span>
          <button type="button" className="fis-btn" disabled>{rotuloBotao}</button>
        </div>
      </>
    );
  }

  const recibo = revisao.recibo;
  const restaAlgo = aguardando.length + errosAbertos.length + prontas.length > 0;

  return (
    <>
      <div className="fat-modal__body ui-scroll-y fat-xml-stage__body">
        <div className="fat-xml-review" ref={topoRef}>
          {erro && (
            <section className="fat-xml-review__card fat-xml-review__card--erro" role="alert">
              <h3>Gravação não concluída</h3>
              <p>{erro}</p>
              <p>Nada foi gravado. A revisão continua igual.</p>
            </section>
          )}

          {modo === 'resultado' && recibo && (
            <section className="fat-xml-review__card" role="status">
              <h3>{restaAlgo ? `${qtd(recibo.salvos)} nota${recibo.salvos === 1 ? '' : 's'} gravada${recibo.salvos === 1 ? '' : 's'}` : 'Importação concluída'}</h3>
              <div className="fat-xml-review__kpis">
                <div><small>Novas no faturamento</small><strong>{qtd(recibo.salvos)}</strong></div>
                <div><small>Já existiam</small><strong>{qtd(recibo.duplicadas)}</strong></div>
                <div data-cor="receita"><small>Receita gravada</small><strong>{valor(recibo.faturamentoCentavos)}</strong></div>
                <div><small>Tiradas desta importação</small><strong>{qtd((recibo.tiradas || 0) + (recibo.errosTirados || 0))}</strong></div>
                <div data-cor="pendente"><small>Ainda aguardando você</small><strong>{qtd(aguardando.length + errosAbertos.length + prontas.length)}</strong></div>
              </div>
            </section>
          )}

          {parciais.length > 0 && (
            <section className="fat-xml-review__card fat-xml-review__card--aviso">
              <h3>{parciais.map(periodo).join(', ')} {parciais.length === 1 ? 'está parcial' : 'estão parciais'}</h3>
              <p>Ainda há notas desta importação sem decisão. <strong>O PGDAS {parciais.length === 1 ? 'desse mês' : 'desses meses'} fica travado</strong> até você decidir ou tirar essas notas.</p>
              {modo === 'resultado' && (
                <p className="fat-xml-review__acoes-inline">
                  <button type="button" className="fis-btn" onClick={() => onModo?.('revisar')}>Resolver agora</button>
                </p>
              )}
            </section>
          )}

          {!!revisao.bloqueios?.length && (
            <section className="fat-xml-review__card fat-xml-review__card--erro" role="alert">
              <h3>O envio não pode ser gravado</h3>
              <ul>{revisao.bloqueios.map((b, i) => <li key={i}>{ERRO[b.codigo] || MOTIVO[b.codigo]?.(b) || b.detalhe || b.codigo}</li>)}</ul>
              <p>Corrija os arquivos e importe de novo.</p>
            </section>
          )}

          {/* A — a conta dos arquivos */}
          <section className="fat-xml-review__card" aria-label="A conta dos arquivos">
            <h3>A conta dos arquivos</h3>
            <div className="fat-xml-review__conta">
              <div><strong>{qtd(revisao.arquivos)}</strong><small>arquivos enviados</small></div><span aria-hidden="true">=</span>
              <div><strong>{qtd(conta.nota)}</strong><small>com nota</small></div><span aria-hidden="true">+</span>
              <button type="button" onClick={() => setAba('copias')} disabled={!conta.copia}><strong>{qtd(conta.copia)}</strong><small>cópia(s) da mesma nota</small></button><span aria-hidden="true">+</span>
              <button type="button" data-cor="tomada" onClick={() => setAba('avisos')} disabled={!conta.evento}><strong>{qtd(conta.evento)}</strong><small>aviso(s) · não são notas</small></button><span aria-hidden="true">+</span>
              <button type="button" data-cor={conta.erro ? 'cancelada' : undefined} onClick={() => setAba('erros')} disabled={!conta.erro}><strong>{qtd(conta.erro)}</strong><small>com erro</small></button>
              {conta.outro > 0 && <><span aria-hidden="true">+</span><div><strong>{qtd(conta.outro)}</strong><small>repetidos/sem conteúdo</small></div></>}
            </div>
            {somaConta !== revisao.arquivos && (
              <p className="fat-xml-review__diferenca">A soma dá {qtd(somaConta)}: diferença de {qtd(revisao.arquivos - somaConta)} arquivo(s). Revisão anterior a esta tela; a contagem detalhada vale para novas importações.</p>
            )}
            {errosLocais.length > 0 && <p>Além disso, {qtd(errosLocais.length)} arquivo(s) ficaram fora do envio. Veja em “Com erro”.</p>}
          </section>

          {/* B — as notas */}
          <section className="fat-xml-review__card" aria-label="As notas">
            <h3>As {qtd(vivas.length)} notas{competencias.length ? ` · ${competencias.map(periodo).join(', ')}` : ''}</h3>
            <div className="fat-xml-review__kpis">
              <div data-cor="receita"><small>Emitidas com receita · {qtd(comReceita.length)}</small><strong>{valor(soma(comReceita, 'servico') + soma(comReceita, 'comercio'))}</strong></div>
              <div data-cor="neutro"><small>Emitidas sem receita · {qtd(semReceita.length)}</small><strong>{valor(soma(semReceita, 'valor'))}</strong></div>
              <div data-cor="tomada"><small>Tomadas (compras) · {qtd(tomadas.length)}</small><strong>{valor(soma(tomadas, 'valor'))}</strong></div>
              <div data-cor="cancelada"><small>Canceladas · {qtd(canceladas.length)}</small><strong>{valor(soma(canceladas, 'valor'))}</strong></div>
              <div data-cor="pendente"><small>Precisam de você · {qtd(pendTodas.length)}</small><strong>{valor(soma(pendTodas, 'valor'))}</strong></div>
            </div>
            <p>Só a receita entra no faturamento e no DAS. Tomadas e notas sem receita são gravadas, mas não somam.</p>
          </section>

          {/* C — precisam de você */}
          {modo === 'revisar' && (pendentes.length > 0 || errosAbertos.length > 0) && (
            <section className="fat-xml-review__card fat-xml-review__card--aviso" aria-label="Precisam de você">
              <h3>Precisam de você · {qtd(pendentes.length + errosAbertos.length)}</h3>
              <p>Decida agora ou deixe para depois. Isso não impede a gravação das outras notas.</p>
              <fieldset disabled={ocupado} className="fat-xml-review__decisions">
                {pendentes.map((n) => {
                  const d = decisoes[n.id] || {};
                  const vinculadas = notas.filter((x) => x.vinculo === n.vinculo && x.id !== n.id && !x.gravada && !x.descartada).length;
                  return (
                    <div className="fat-xml-review__pending-row" key={n.id}>
                      <div>
                        <strong>{ORIGEM[n.origem] || 'Nota'} {n.numero || n.arquivo} · {periodo(n.competencia)} · {valor(n.valor)}</strong>
                        <p>{n.motivos.map(motivoTexto).join(' ')}</p>
                        <small title={n.arquivo}>{n.arquivo}{vinculadas ? ` · ${vinculadas} documento(s) vinculado(s) seguem esta decisão` : ''}</small>
                      </div>
                      <div className="fat-xml-review__decision">
                        <label>
                          <select className="fis-input" aria-label={`Decisão para a nota ${n.numero || n.arquivo}`}
                            value={d.destino || ''} onChange={(e) => decidir(n.id, { destino: e.target.value })}>
                            <option value="">Resolver depois</option>
                            {n.revisavel && <option value="receita">Entra no faturamento</option>}
                            {n.revisavel && <option value="sem_receita">Registrar sem receita</option>}
                            <option value="tirar">Tirar desta importação</option>
                          </select>
                        </label>
                        {d.destino && (
                          <label>
                            <input className="fis-input" placeholder="Justificativa (obrigatória)" maxLength={500}
                              aria-label={`Justificativa da nota ${n.numero || n.arquivo}`}
                              value={d.justificativa || ''} onChange={(e) => decidir(n.id, { justificativa: e.target.value })} />
                          </label>
                        )}
                        <small className="fat-xml-review__consequencia">
                          {d.destino === 'receita' ? `Soma ${valor(n.baseRevisao || n.valor)} na receita de ${periodo(n.competencia)} (Comércio) e entra no DAS.`
                            : d.destino === 'sem_receita' ? 'Gravada no histórico como fora do faturamento: não soma na receita nem no DAS.'
                              : d.destino === 'tirar' ? 'Não é gravada. Sai desta revisão e deixa de travar a competência. Para usar depois, importe de novo.'
                                : `Fica nesta revisão. ${periodo(n.competencia)} continua parcial.`}
                          {d.destino && !d.justificativa?.trim() ? ' Escreva a justificativa para aplicar.' : ''}
                        </small>
                      </div>
                    </div>
                  );
                })}
                {errosAbertos.map((e) => (
                  <div className="fat-xml-review__pending-row" key={e.id}>
                    <div>
                      <strong>Arquivo com erro · {e.arquivo || '—'}</strong>
                      <p>{ERRO[e.codigo] || e.detalhe || e.codigo}{e.chave ? ` Nota ${e.numero || e.chave.slice(25, 34).replace(/^0+/, '')}${e.noFaturamento ? `: no faturamento como ${e.noFaturamento}. Confira se ela foi mesmo cancelada.` : ': não está no faturamento.'}` : ''}</p>
                    </div>
                    <div className="fat-xml-review__decision">
                      <label className="fat-xml-review__check">
                        <input type="checkbox" checked={errosTirar.has(e.id)} onChange={() => alternarErro(e.id)} />
                        <span>Tirar desta importação</span>
                      </label>
                      <small className="fat-xml-review__consequencia">{errosTirar.has(e.id) ? 'O arquivo é ignorado. Nada dele é gravado.' : 'Fica listado nesta revisão.'}</small>
                    </div>
                  </div>
                ))}
              </fieldset>
            </section>
          )}

          {/* D — lista de tudo que entrou */}
          <section className="fat-xml-review__card" aria-label="Lista de tudo que entrou">
            <h3>Lista de tudo que entrou</h3>
            <div className="fat-xml-review__tabs" role="tablist">
              {abas.map(([id, rotulo, n]) => (
                <button key={id} type="button" role="tab" aria-selected={abaAtual === id}
                  className={abaAtual === id ? 'is-on' : undefined} onClick={() => setAba(id)}>
                  {rotulo} · {qtd(n)}
                </button>
              ))}
            </div>
            {abaAtual === 'gravar' && (
              <p>{qtd(selecionadas.length)} de {qtd(prontas.length)} marcadas. Desmarque o que quiser deixar para outro envio.
                {vinculosBloqueados.size > 0 && prontas.length < calc.abertas.length - pendentes.length ? ' Notas vinculadas a uma pendência aguardam junto com ela.' : ''}</p>
            )}
            <label className="fat-xml-review__search">
              <input className="fis-input" type="search" placeholder="Buscar por número, chave, CNPJ ou arquivo" aria-label="Buscar nesta aba"
                value={busca} onChange={(e) => setBusca(e.target.value)} />
            </label>
            <div className="ui-scroll-x">{tabela()}</div>
            <Paginador pagina={pagina} total={lista.length} onPagina={setPagina} />
          </section>
        </div>
      </div>

      {modo === 'resultado' ? (
        <div className="fat-modal__footer fat-preview-actions fat-xml-review__actions">
          {onHistorico && <button type="button" className="fis-btn fis-btn--ghost" onClick={onHistorico}>Ver histórico da importação</button>}
          <button type="button" className="fis-btn fis-btn--ghost" onClick={onImportarMais}>Importar mais</button>
          <span className="fat-xml-review__spacer" />
          {restaAlgo && <button type="button" className="fis-btn fis-btn--ghost" onClick={() => onModo?.('revisar')}>Continuar revisão</button>}
          <button type="button" className="fis-btn" onClick={onFechar}>Ver faturamento</button>
        </div>
      ) : (
        <div className="fat-modal__footer fat-preview-actions fat-xml-review__actions">
          <span aria-live="polite">
            <strong>{qtd(nGravar)} nota{nGravar === 1 ? '' : 's'}</strong> · <strong data-cor="receita">{valor(receitaSel)}</strong> de receita
            {nTirar ? ` · ${qtd(nTirar)} a tirar` : ''}{aguardando.length ? ` · ${qtd(aguardando.length)} aguardando você` : ''}
          </span>
          <button type="button" className="fis-btn" onClick={() => (nTirar ? setConfirmar(true) : aplicar())}
            disabled={ocupado || !(nGravar + nTirar) || revisao.bloqueios?.length > 0}>
            {rotuloBotao}
          </button>
        </div>
      )}
      <ConfirmModal
        open={confirmar}
        title="Tirar da importação"
        message={nTirar === 1 ? '1 item vai sair desta importação sem ser gravado.' : `${qtd(nTirar)} itens vão sair desta importação sem serem gravados.`}
        detail={nGravar === 1 ? 'A nota marcada para gravar será gravada.' : nGravar ? `As ${qtd(nGravar)} notas marcadas para gravar serão gravadas.` : 'Para usar depois, importe os arquivos de novo.'}
        confirmLabel={nGravar ? `Gravar ${qtd(nGravar)} e tirar ${qtd(nTirar)}` : `Tirar ${qtd(nTirar)}`}
        cancelLabel="Voltar"
        onConfirm={aplicar}
        onCancel={() => setConfirmar(false)}
      />
    </>
  );
}
