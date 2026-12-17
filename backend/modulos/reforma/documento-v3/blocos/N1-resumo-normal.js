'use strict';

const C4 = require('./C4-credito-compras');
const { esc } = require('../tema-v3');

const META = {
  id: 'N1',
  titulo: 'Análise normal',
  descricao: 'Síntese executiva do mesmo contrato tributário usado no relatório detalhado',
};

function fBRL(valor) {
  return `R$ ${(Number(valor) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;
}

function fPct(valor) {
  return `${Number(valor || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
}

function mensal(valorAnual) {
  return valorAnual == null ? null : Number(valorAnual) / 12;
}

function fatorLabel(fator) {
  const n = Number(fator);
  if (!Number.isFinite(n)) return 'A confirmar';
  if (n <= 0) return 'Alíquota zero';
  if (n >= 1) return 'Sem redutor';
  return `Redução de ${Math.round((1 - n) * 10000) / 100}%`;
}

function fmtCnpj(valor) {
  const d = String(valor || '').replace(/\D/g, '').slice(0, 14);
  return d.length === 14
    ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
    : String(valor || '—');
}

function artigoDo(item) {
  return String(item?.artigo || item?.perfilId || '').replace(/\D/g, '') || null;
}

function identidadeFatia(item) {
  const codigos = (item?.codigosFiscais || []).map((c) => `${c.fonte}:${c.codigo}`).sort().join('|');
  return [item?.anexo, item?.familia, artigoDo(item), item?.receitaMes, codigos].join('::');
}

function fatiasCanonicas(simulacao) {
  const fatias = simulacao?.packsFatias || [];
  const grupos = new Map();
  for (const item of fatias) {
    const chave = identidadeFatia(item);
    const atual = grupos.get(chave);
    if (!atual || item.modoCondicao === 'com-condicao') grupos.set(chave, item);
  }
  return [...grupos.values()].sort((a, b) => Number(b.receitaMes || 0) - Number(a.receitaMes || 0));
}

function resumoEmpresa(ctx) {
  const emp = ctx.empresa || {};
  const regime = emp.regimeLabel || emp.regime || emp.raw?.regime_tributario || '—';
  return `<section class="n1-card n1-identificacao">
    <div><span>Empresa</span><b>${esc(emp.razao || emp.nome || '—')}</b></div>
    <div><span>CNPJ</span><b>${esc(fmtCnpj(emp.cnpj))}</b></div>
    <div><span>Competência</span><b>${esc(ctx.competencia?.label || '—')}</b></div>
    <div><span>Regime</span><b>${esc(regime)}</b></div>
  </section>`;
}

function resumoExecutivo(ctx) {
  const sim = ctx.simulacao || {};
  const fatias = fatiasCanonicas(sim);
  const comBeneficio = fatias.filter((f) => Number.isFinite(Number(f.fatorAliquota)) && Number(f.fatorAliquota) < 1);
  const condicionadas = fatias.filter((f) => f.modoCondicao || (f.condicoesJuridicas || []).length);
  const receita = Number(sim.packsTotais?.[0]?.receitaMes ?? ctx.emissaoMes?.totalCentavos / 100 ?? 0);
  const texto = !sim.caso
    ? 'A competência não produziu base suficiente para simulação.'
    : `${fatias.length} tratamento(s) fiscal(is) compõem o mês; ${comBeneficio.length} possuem redução ou alíquota zero${condicionadas.length ? ` e ${condicionadas.length} exigem confirmação jurídica` : ''}.`;
  return `<section class="n1-card n1-executivo">
    <div class="n1-card__titulo">Resumo executivo</div>
    <div class="n1-executivo__valor">${fBRL(receita)} <span>de receita analisada no mês</span></div>
    <p>${esc(texto)}</p>
  </section>`;
}

function baseLegal(ctx) {
  const cards = ctx.enquadramentoLegal?.cards || [];
  if (!cards.length) return '';
  const linhas = cards.slice(0, 5).map((card) => {
    const arts = (card.artigos || []).join(', ') || '14 e 16';
    const atividade = card.atividade?.descricao || card.perfilNome || 'Atividade analisada';
    const status = card.status === 'sem_redutor' ? 'Regra geral' : fatorLabel(card.fator);
    return `<li><b>${esc(atividade)}</b><span>LC 214/2025, art. ${esc(arts)} · ${esc(status)}</span></li>`;
  }).join('');
  const restantes = Math.max(0, cards.length - 5);
  return `<section class="n1-card"><div class="n1-card__titulo">Base legal e enquadramento principal</div>
    <ul class="n1-lista">${linhas}</ul>${restantes ? `<p class="n1-nota">+ ${restantes} atividade(s) no relatório detalhado.</p>` : ''}</section>`;
}

function composicao(ctx) {
  const fatias = fatiasCanonicas(ctx.simulacao);
  if (!fatias.length) return '';
  const linhas = fatias.map((item) => {
    const artigo = artigoDo(item);
    const titulo = item.perfilNome || item.familia || 'Tratamento fiscal';
    const fator = item.modoCondicao === 'com-condicao'
      ? `${fatorLabel(item.fatorAliquota)} se confirmada; regra geral sem a hipótese`
      : fatorLabel(item.fatorAliquota);
    return `<tr><td>${esc(titulo)}</td><td>${artigo ? `Art. ${esc(artigo)}` : 'Regra geral'}</td>
      <td>${fBRL(item.receitaMes)}</td><td>${fPct(item.pctEmissao)}</td><td>${esc(fator)}</td></tr>`;
  }).join('');
  return `<section class="n1-card"><div class="n1-card__titulo">Composição resumida do mês</div>
    <div class="n1-tabela-wrap"><table class="n1-tabela"><thead><tr><th>Tratamento</th><th>Fundamento</th><th>Receita</th><th>%</th><th>Efeito</th></tr></thead>
    <tbody>${linhas}</tbody></table></div><p class="n1-nota">NCMs, códigos de serviço e evidências completas estão no relatório detalhado.</p></section>`;
}

function packsPrincipais(simulacao) {
  const totais = simulacao?.packsTotais || [];
  const com = totais.find((p) => p.modoCondicao === 'com-condicao' || p.cenarioCondicional?.id === 'com-condicao');
  const sem = totais.find((p) => p.modoCondicao === 'sem-condicao' || p.cenarioCondicional?.id === 'sem-condicao');
  return com && sem ? [{ id: 'com', label: 'Com hipótese', pack: com }, { id: 'sem', label: 'Sem hipótese', pack: sem }]
    : totais[0] ? [{ id: 'provavel', label: 'Cenário provável', pack: totais[0] }] : [];
}

function mapaCredito(ctx) {
  if (!ctx.creditoCompras?.temCredito) return new Map();
  const creditoPorAno = ctx.creditoCompras?.cenariosCredito?.provavel?.creditoPorAno;
  const data = C4.simulacaoComCredito(ctx.simulacao, ctx.creditoCompras, creditoPorAno);
  return new Map((data?.packsTotais || []).map((p) => [
    `${p.modoCondicao || p.cenarioCondicional?.id || 'provavel'}:${p.anexo || ''}`,
    p,
  ]));
}

function packComCredito(mapa, item) {
  const modo = item.pack.modoCondicao || item.pack.cenarioCondicional?.id || 'provavel';
  return mapa.get(`${modo}:${item.pack.anexo || ''}`) || null;
}

function simulacao(ctx) {
  const cenarios = packsPrincipais(ctx.simulacao);
  if (!cenarios.length) return '';
  const credito = mapaCredito(ctx);
  const anos = [...new Set(cenarios.flatMap((c) => (c.pack.anos || []).map((a) => a.ano)))].sort();
  const cab = cenarios.map((c) => `<th>${esc(c.label)}</th>`).join('');
  const linhas = anos.map((ano) => {
    const normal = cenarios[0].pack.anos?.find((a) => a.ano === ano);
    const celulas = cenarios.map((cenario) => {
      const linha = cenario.pack.anos?.find((a) => a.ano === ano);
      const packCredito = packComCredito(credito, cenario);
      const linhaCredito = packCredito?.anos?.find((a) => a.ano === ano);
      const semCredito = mensal(linhaCredito?.custoHibridoSemCredito ?? linha?.custoHibridoAbsorve);
      const comCredito = mensal(linhaCredito?.custoHibridoAbsorve);
      if (semCredito == null) return '<td>—</td>';
      return `<td><b>${fBRL(semCredito)}</b>${comCredito != null && Math.abs(comCredito - semCredito) >= 0.005
        ? `<span>Com crédito potencial: ${fBRL(comCredito)}</span>` : ''}</td>`;
    }).join('');
    return `<tr${ano === 2033 ? ' class="n1-atual"' : ''}><td><b>${ano}</b><span>${esc(normal?.fase || '')}</span></td>
      <td><b>${normal?.custoNormal != null ? fBRL(mensal(normal.custoNormal)) : '—'}</b></td>${celulas}</tr>`;
  }).join('');
  return `<section class="n1-card"><div class="n1-card__titulo">Simulação aglutinada — valores mensais</div>
    <div class="n1-tabela-wrap"><table class="n1-tabela n1-simulacao"><thead><tr><th>Ano</th><th>Simples normal</th>${cab}</tr></thead>
    <tbody>${linhas}</tbody></table></div><p class="n1-nota">Cenários com e sem hipótese são alternativas para a mesma receita e não se somam. Crédito é estimativa potencial.</p></section>`;
}

function condicoes(ctx) {
  const unicas = new Map();
  for (const item of fatiasCanonicas(ctx.simulacao)) {
    const art = artigoDo(item);
    for (const cond of item.condicoesJuridicas || []) {
      const texto = String(cond?.texto || '').trim();
      if (texto) unicas.set(`${art}:${texto}`, { art, texto });
    }
  }
  for (const prova of ctx.provasPendentes || []) {
    const texto = String(prova?.rotulo || prova?.textoPublico || '').trim();
    if (texto) unicas.set(`prova:${texto}`, { art: null, texto });
  }
  const itens = [...unicas.values()].slice(0, 6);
  if (!itens.length) return '<section class="n1-card"><div class="n1-card__titulo">Condições e recomendações</div><p>Não foram identificadas condições materiais adicionais nesta competência.</p></section>';
  return `<section class="n1-card"><div class="n1-card__titulo">Condições jurídicas essenciais</div><ul class="n1-checklist">${itens.map((i) =>
    `<li>${i.art ? `<b>Art. ${esc(i.art)}</b>` : ''}<span>${esc(i.texto)}</span></li>`).join('')}</ul>
    ${unicas.size > itens.length ? `<p class="n1-nota">+ ${unicas.size - itens.length} condição(ões) no relatório detalhado.</p>` : ''}</section>`;
}

function conclusao(ctx) {
  const fatias = fatiasCanonicas(ctx.simulacao);
  const exigeRevisao = fatias.some((f) => f.modoCondicao || (f.condicoesJuridicas || []).length || f.status === 'duvida');
  return `<section class="n1-conclusao"><div class="n1-card__titulo">Conclusão</div><p>${exigeRevisao
    ? 'A simulação identificou tratamentos condicionados. Confirme as condições acima antes de adotar o cenário com benefício.'
    : 'A simulação foi apresentada com os tratamentos identificados para a competência. Revise cadastro e documentos antes da decisão tributária.'}</p>
    <span>Este é um estudo de cenário. O relatório detalhado conserva todas as evidências, fundamentos e memórias de cálculo.</span></section>`;
}

function render(ctx = {}) {
  return `<div class="rt3-bloco bloco-N1" data-bloco="N1"><div class="sec">
    <div class="rt3-cap">Análise da Reforma Tributária</div><hr class="rt3-cap-rule">
    ${resumoEmpresa(ctx)}${resumoExecutivo(ctx)}${baseLegal(ctx)}${composicao(ctx)}${simulacao(ctx)}${condicoes(ctx)}${conclusao(ctx)}
  </div></div>`;
}

function css() {
  return `.bloco-N1{font-size:9px}.bloco-N1 .n1-card{margin:9px 0;padding:9px 10px;border:1px solid #d9dee7;border-radius:7px;break-inside:avoid}
.bloco-N1 .n1-card__titulo{margin:0 0 7px;font-size:11px;font-weight:800;color:var(--ink,#1f2733)}
.bloco-N1 .n1-identificacao{display:grid;grid-template-columns:2fr 1.2fr .8fr 1fr;gap:8px}.bloco-N1 .n1-identificacao div{display:grid;gap:2px}.bloco-N1 .n1-identificacao span{font-size:7px;text-transform:uppercase;color:var(--muted,#5a6473);font-weight:800}
.bloco-N1 .n1-executivo__valor{font-size:17px;font-weight:850;color:var(--brand,var(--navy,#15223f))}.bloco-N1 .n1-executivo__valor span{font-size:8px;font-weight:600;color:var(--muted,#5a6473)}.bloco-N1 p{margin:4px 0 0;line-height:1.4}
.bloco-N1 .n1-lista,.bloco-N1 .n1-checklist{list-style:none;margin:0;padding:0;display:grid;gap:5px}.bloco-N1 .n1-lista li,.bloco-N1 .n1-checklist li{display:flex;justify-content:space-between;gap:10px;padding-bottom:5px;border-bottom:1px solid #e7eaf0}.bloco-N1 .n1-lista span,.bloco-N1 .n1-checklist span{color:var(--muted,#5a6473)}
.bloco-N1 .n1-tabela-wrap{overflow:hidden;border:1px solid #cbd3de;border-radius:6px}.bloco-N1 .n1-tabela{width:100%;border-collapse:collapse}.bloco-N1 .n1-tabela th{padding:5px 6px;text-align:left;background:var(--brand,var(--navy,#15223f));color:#fff;font-size:7px}.bloco-N1 .n1-tabela td{padding:5px 6px;border-bottom:1px solid #e2e6ec;vertical-align:top}.bloco-N1 .n1-tabela tr:last-child td{border-bottom:0}.bloco-N1 .n1-tabela td span{display:block;margin-top:2px;font-size:7px;color:var(--muted,#5a6473)}.bloco-N1 .n1-atual td{background:#fff6df}.bloco-N1 .n1-nota{font-size:7px;color:var(--muted,#5a6473)}
.bloco-N1 .n1-conclusao{margin-top:10px;padding:10px 12px;border-left:4px solid var(--brand,var(--navy,#15223f));background:#f7f9fb;break-inside:avoid}.bloco-N1 .n1-conclusao span{display:block;margin-top:5px;font-size:7px;color:var(--muted,#5a6473)}`;
}

module.exports = { META, render, css, fatiasCanonicas, packsPrincipais };
