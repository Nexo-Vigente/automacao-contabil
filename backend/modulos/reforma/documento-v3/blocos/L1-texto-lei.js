// /**
//  * Bloco L1 — Artigo completo + trecho do cliente + condições + tese.
//  * Auditoria: não economizar texto; checklist de comprovação explícito.
//  */
// 'use strict';
// 
// const { esc } = require('../../documento-v2/tema');
// const { indicesZonaCondicao } = require('../condicoes-catalogo-v2');
// const { comoChegamos } = require('../como-chegamos-v2');
// 
// const META = {
//   id: 'L1',
//   titulo: 'Texto da lei',
//   descricao: 'Lei integral + inciso + condições + tese',
// };
// 
// function badgeRedutor(art) {
//   if (art.redutor) {
//     return '<span class="lc-badge lc-badge--redutor">Redutor setorial</span>';
//   }
//   return '<span class="lc-badge lc-badge--padrao">Alíquota-padrão</span>';
// }
// 
// function badgeStatus(tese) {
//   if (!tese?.status) return '';
//   if (tese.status === 'entra') {
//     return '<span class="lc-badge lc-badge--entra">Enquadra</span>';
//   }
//   if (tese.status === 'duvida') {
//     return '<span class="lc-badge lc-badge--duvida">Dúvida</span>';
//   }
//   if (tese.status === 'excluido') {
//     return '<span class="lc-badge lc-badge--fora">Fora deste mapa</span>';
//   }
//   if (tese.status === 'padrao' || tese.padrao) {
//     return '<span class="lc-badge lc-badge--padrao-ativ">Alíquota cheia</span>';
//   }
//   return '';
// }
// 
// function labelStatusTitulo(tese) {
//   if (!tese?.status) return 'Por que se enquadra';
//   if (tese.status === 'entra') return 'Por que se enquadra';
//   if (tese.status === 'duvida') return 'Por que está em dúvida';
//   if (tese.status === 'excluido') return 'Por que não entra neste mapa';
//   if (tese.status === 'padrao' || tese.padrao) return 'Por que sem redutor setorial';
//   return 'Nossa tese';
// }
// 
// function formatoCnae(dig) {
//   const d = String(dig || '').replace(/\D/g, '').slice(0, 7);
//   if (d.length !== 7) return d;
//   return `${d.slice(0, 4)}-${d.slice(4, 5)}/${d.slice(5)}`;
// }
// 
// function romanoDaLinha(texto) {
//   const m = String(texto || '').match(/^([IVXLC]+)\s*[-–.]/i);
//   return m ? m[1].toUpperCase() : null;
// }
// 
// function incisoAncora(tese, condicoes) {
//   if (tese?.inciso) return String(tese.inciso).toUpperCase();
//   if (condicoes?.inciso) return String(condicoes.inciso).toUpperCase();
//   const pq = String(tese?.tesev2 || tese?.porque || '');
//   const m = pq.match(/§\s*\d+[ºo°]?\s*([IVXLC]+)\b/i)
//     || pq.match(/\binciso\s+([IVXLC]+)\b/i)
//     || pq.match(/\bart\.?\s*\d+\s*([IVXLC]+)\b/i)
//     || pq.match(/\b252\s*([IVXLC]+)\b/i);
//   return m ? m[1].toUpperCase() : null;
// }
// 
// function linhaMencionaCnae(texto, dig) {
//   const t = String(texto || '');
//   const d = String(dig || '').replace(/\D/g, '').slice(0, 7);
//   if (!d) return false;
//   if (t.replace(/\D/g, '').includes(d)) return true;
//   const fmt = formatoCnae(d);
//   return fmt && t.includes(fmt);
// }
// 
// const SECOES_TESE_V2 = new Set([
//   'O QUE ESTAMOS DIZENDO',
//   'DE ONDE VEIO O CNAE',
//   'CADEIA (COMO SE LIGA)',
//   'CADEIA (COMO SE LIGA):',
//   'POR QUE ENTRA',
//   'POR QUE É DÚVIDA',
//   'POR QUE É DÚVIDA (E NÃO ENTRA)',
//   'POR QUE FICA DE FORA',
//   'POR QUE FICA DE FORA DESTE BLOCO',
//   'O QUE NÃO É',
//   'O QUE PROVA OU DERRUBA',
//   'CONTADOR CONFIRMA',
//   'EM RESUMO DA CADEIA',
//   'EM RESUMO DA CADEIA:',
// ]);
// 
// function ehCabecalhoSecao(linha) {
//   const t = String(linha || '').trim().replace(/:$/, '');
//   if (!t) return false;
//   if (SECOES_TESE_V2.has(t.toUpperCase())) return true;
//   if (/^Cadeia \(como se liga\)/i.test(t)) return true;
//   return false;
// }
// 
// function ehLinhaCadeia(linha) {
//   const t = String(linha || '').trim();
//   return /^(Código de serviço|NBS |cClassTrib |→|•|\(\+)/i.test(t)
//     || /^→\s*liga ao CNAE/i.test(t)
//     || /^\(rótulo prefeitura/i.test(t)
//     || /^\d+\)\s+/.test(t);
// }
// 
// /** Formata tesev2 preservando a cadeia NBS → código → CNAE. */
// function formatarTeseV2Html(raw) {
//   const blocos = String(raw || '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
//   return blocos.map((bloco) => {
//     const linhas = bloco.split('\n').map((l) => l.trimEnd());
//     const first = (linhas[0] || '').trim();
// 
//     if (ehCabecalhoSecao(first)) {
//       const titulo = first.replace(/:$/, '');
//       const resto = linhas.slice(1).map((l) => l.trim()).filter(Boolean);
//       const corpo = resto.map((l) => {
//         if (ehLinhaCadeia(l) || /^NBS /i.test(l) || /^Código de serviço/i.test(l)) {
//           return `<div class="lc-tese__chain">${esc(l)}</div>`;
//         }
//         const num = l.match(/^(\d+)\)\s+(.*)$/);
//         if (num) {
//           return `<div class="lc-tese__ponto"><span class="lc-tese__n">${esc(num[1])}</span><p class="lc-tese__p">${esc(num[2])}</p></div>`;
//         }
//         return `<p class="lc-tese__p">${esc(l)}</p>`;
//       }).join('\n');
//       return `<div class="lc-tese__sec"><div class="lc-tese__sec-t">${esc(titulo)}</div>${corpo}</div>`;
//     }
// 
//     if (linhas.some((l) => ehLinhaCadeia(l) || /^Código de serviço/i.test(l.trim()))) {
//       return `<div class="lc-tese__sec">${linhas.map((l) => {
//         const t = l.trim();
//         if (!t) return '';
//         return `<div class="lc-tese__chain">${esc(t)}</div>`;
//       }).join('\n')}</div>`;
//     }
// 
//     const reco = first.match(/^Recomenda[cç][aã]o:\s*(.*)$/i);
//     if (reco) {
//       return `<div class="lc-tese__reco"><span class="lc-tese__reco-lab">Recomendação</span><p class="lc-tese__p">${esc(reco[1])}</p></div>`;
//     }
// 
//     return `<p class="lc-tese__p">${esc(linhas.map((l) => l.trim()).filter(Boolean).join(' '))}</p>`;
//   }).join('\n');
// }
// 
// function formatarTeseHtml(porque) {
//   const raw = String(porque || '').trim();
//   if (!raw) return '<p class="txt muted">Tese ainda não cadastrada neste CNAE/inciso.</p>';
// 
//   let cortado = raw.split(/\n———\n/)[0].trim();
//   cortado = cortado.split(/\n———\nTom da análise:/i)[0].trim();
// 
//   if (/^O QUE ESTAMOS DIZENDO/m.test(cortado) || /Cadeia \(como se liga\)/i.test(cortado)) {
//     return formatarTeseV2Html(cortado);
//   }
// 
//   const partes = cortado.split(/\n{2,}/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
// 
//   return partes.map((p) => {
//     const reco = p.match(/^Recomenda[cç][aã]o:\s*(.*)$/i);
//     if (reco) {
//       return `<div class="lc-tese__reco"><span class="lc-tese__reco-lab">Recomendação</span><p class="lc-tese__p">${esc(reco[1])}</p></div>`;
//     }
//     const num = p.match(/^(\d+)\)\s+(.*)$/);
//     if (num) {
//       return `<div class="lc-tese__ponto"><span class="lc-tese__n">${esc(num[1])}</span><p class="lc-tese__p">${esc(num[2])}</p></div>`;
//     }
//     return `<p class="lc-tese__p">${esc(p)}</p>`;
//   }).join('\n');
// }
// 
// function painelTeseHtml(tese) {
//   if (!tese) return '';
//   const meta = [];
//   if (tese.inciso) {
//     meta.push(`Inciso <b>${esc(tese.inciso)}</b>${tese.incisoNome ? ` — ${esc(tese.incisoNome)}` : ''}`);
//   }
//   if (tese.cnae) {
//     meta.push(`CNAE <b>${esc(formatoCnae(tese.cnae))}</b>`);
//   }
//   if (tese.nome || tese.nomeCompleto) {
//     meta.push(esc(tese.nomeCompleto || tese.nome));
//   }
//   if (tese.fonteTese === 'tesev2') {
//     meta.push('<span class="lc-tese__fonte">tese v2</span>');
//   }
// 
//   const cls = tese.status === 'duvida'
//     ? 'lc-tese lc-tese--duvida'
//     : (tese.status === 'excluido'
//       ? 'lc-tese lc-tese--fora'
//       : (tese.status === 'padrao' || tese.padrao
//         ? 'lc-tese lc-tese--padrao'
//         : 'lc-tese lc-tese--entra'));
// 
//   const corpo = tese.tesev2 || tese.porque;
// 
//   return `<aside class="${cls}" aria-label="Tese do catálogo">
//     <div class="lc-tese__rail" aria-hidden="true"></div>
//     <div class="lc-tese__box">
//       <div class="lc-tese__top">
//         <div class="lc-tese__tit">${esc(labelStatusTitulo(tese))}</div>
//         ${badgeStatus(tese)}
//       </div>
//       ${meta.length ? `<div class="lc-tese__meta">${meta.join(' · ')}</div>` : ''}
//       <div class="lc-tese__body">${formatarTeseHtml(corpo)}</div>
//     </div>
//   </aside>`;
// }
// 
// /** Checklist de comprovação (PF / a–e / anexo NBS etc.). */
// function painelCondicoesHtml(cond) {
//   if (!cond) return '';
//   const itens = cond.itens || [];
//   const nao = cond.naoImpede || [];
//   const passos = cond.passos || [];
//   if (!itens.length && !nao.length && !cond.excecao && !passos.length) return '';
// 
//   const lis = itens.map((it, i) => {
//     const flag = it.autoFlag
//       ? '<span class="lc-cond__flag">conferir</span>'
//       : '';
//     const lab = `<span class="lc-cond__id">${i + 1}</span>`;
//     return `<li class="lc-cond__li">${lab}<span class="lc-cond__txt">${esc(it.texto)}</span>${flag}</li>`;
//   }).join('\n');
// 
//   const naoHtml = nao.length
//     ? `<div class="lc-cond__sub">
//         <div class="lc-cond__sub-t">Não impede o redutor</div>
//         <ul class="lc-cond__ul lc-cond__ul--soft">${nao.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
//       </div>`
//     : '';
// 
//   const excHtml = cond.excecao
//     ? `<div class="lc-cond__exc"><b>Exceção:</b> ${esc(cond.excecao)}</div>`
//     : '';
// 
//   const passosHtml = passos.length
//     ? `<div class="lc-cond__sub">
//         <div class="lc-cond__sub-t">Roteiro de comprovação</div>
//         <ol class="lc-cond__ol">${passos.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
//       </div>`
//     : '';
// 
//   return `<section class="lc-cond" aria-label="Condições para comprovar">
//     <div class="lc-cond__top">
//       <div class="lc-cond__tit">${esc(cond.titulo || 'Condições para usar o redutor')}</div>
//       <span class="lc-badge lc-badge--cond">Comprovar</span>
//     </div>
//     <p class="lc-cond__lead">Checklist da lei — confirmar no contrato social, conselho profissional ou anexo, conforme o caso.</p>
//     ${itens.length ? `<ul class="lc-cond__ul">${lis}</ul>` : ''}
//     ${naoHtml}
//     ${excHtml}
//     ${passosHtml}
//   </section>`;
// }
// 
// /**
//  * "Como chegamos até aqui" — relato do trabalho, fixo por artigo.
//  * Sai uma vez por artigo: em empresa com vários CNAEs no mesmo artigo,
//  * os cards seguintes só apontam para o primeiro.
//  */
// function painelComoChegamosHtml(art, jaNarrados) {
//   const rel = comoChegamos(art.num);
//   if (!rel) return '';
// 
//   const chave = String(art.num);
//   if (jaNarrados && jaNarrados.has(chave)) {
//     return `<p class="lc-como__ref">Como chegamos nos vereditos do art. ${esc(chave)} — explicado no primeiro card deste artigo.</p>`;
//   }
//   if (jaNarrados) jaNarrados.add(chave);
// 
//   const passos = (rel.passos || []).map((p, i) => `<div class="lc-como__passo">
//       <span class="lc-como__n">${i + 1}</span>
//       <div class="lc-como__passo-txt">
//         <p class="lc-como__passo-t">${esc(p.titulo)}</p>
//         <p class="lc-como__passo-p">${esc(p.texto)}</p>
//       </div>
//     </div>`).join('\n');
// 
//   const part = (rel.particularidades || []).length
//     ? `<div class="lc-como__part">
//         <p class="lc-como__sub">Particularidades deste artigo</p>
//         <ul class="lc-como__part-ul">${rel.particularidades.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
//       </div>`
//     : '';
// 
//   const res = (rel.resultado || []).map((r) => (r.rotulo
//     ? `<li><b>${esc(r.rotulo)}:</b> ${esc(r.texto)}</li>`
//     : `<li>${esc(r.texto)}</li>`)).join('');
// 
//   return `<section class="lc-como" aria-label="Como chegamos até aqui">
//     <div class="lc-como__top">
//       <div class="lc-como__tit">Como chegamos até aqui</div>
//       <span class="lc-badge lc-badge--metodo">Nosso trabalho</span>
//     </div>
//     <div class="lc-como__lead">
//       <p class="lc-como__lead-t">O que a lei diz</p>
//       <p class="lc-como__lead-p">${esc(rel.leiDiz)}</p>
//     </div>
//     <div class="lc-como__lead lc-como__lead--gap">
//       <p class="lc-como__lead-t">Onde a lei para</p>
//       <p class="lc-como__lead-p">${esc(rel.leiPara)}</p>
//     </div>
//     <p class="lc-como__sub lc-como__sub--forte">Então nós fizemos. Foi assim:</p>
//     ${passos}
//     ${part}
//     <div class="lc-como__res">
//       <p class="lc-como__sub">O que cada resultado significa</p>
//       <ul class="lc-como__res-ul">${res}</ul>
//     </div>
//     <div class="lc-como__limite">
//       <p class="lc-como__sub">O que nós não conseguimos ver daqui</p>
//       <p class="lc-como__limite-p">${esc(rel.limite)}</p>
//     </div>
//   </section>`;
// }
// 
// function remissaoHtml(nums) {
//   const list = (nums || []).filter(Boolean);
//   if (!list.length) return '';
//   const label = list.map((n) => `art. ${esc(n)}`).join(', ');
//   return `<p class="lc-art__remissao">Ver também <b>${label}</b> (regime completo na lei).</p>`;
// }
// 
// function atividadeHtml(art) {
//   if (!art.cnae && !art.cnaeNome) return '';
//   const dig = String(art.cnae || '').replace(/\D/g, '').slice(0, 7);
//   const fmt = dig.length === 7
//     ? `${dig.slice(0, 4)}-${dig.slice(4, 5)}/${dig.slice(5)}`
//     : dig;
//   const nome = art.cnaeNome ? esc(art.cnaeNome) : '';
//   const fat = Number(art.receitaEmissao) > 0;
//   const fatLab = fat
//     ? `<span class="lc-art__ativ-fat">Com faturamento</span>`
//     : `<span class="lc-art__ativ-semfat">Sem faturamento no período</span>`;
//   return `<div class="lc-art__ativ">
//     <div class="lc-art__ativ-row">
//       <span class="lc-art__ativ-lab">CNAE</span>
//       ${fatLab}
//     </div>
//     <div class="lc-art__ativ-cnae">${esc(fmt)}</div>
//     ${nome ? `<div class="lc-art__ativ-nome">${nome}</div>` : ''}
//   </div>`;
// }
// 
// function blocoLinhaHtml(b, { destaque, condicao } = {}) {
//   const tipo = b.tipo || 'texto';
//   if (tipo === 'nota') {
//     return `<div class="lc-lei__nota">${esc(b.texto)}</div>`;
//   }
//   if (destaque) {
//     const st = destaque.status === 'padrao' ? 'padrao' : (destaque.status || 'entra');
//     return `<div class="lc-lei__abriu lc-lei__abriu--${esc(st)}">
//   <div class="lc-lei__linha lc-lei__linha--${esc(tipo)} lc-lei__linha--aberta">
//     <div class="lc-lei__linha-inner">
//       <span class="lc-lei__txt">${esc(b.texto)}</span>
//       ${badgeStatus(destaque)}
//     </div>
//   </div>
//   ${painelTeseHtml(destaque)}
// </div>`;
//   }
//   if (condicao) {
//     return `<div class="lc-lei__linha lc-lei__linha--${esc(tipo)} lc-lei__linha--condicao">
//     <div class="lc-lei__linha-inner">
//       <span class="lc-lei__txt">${esc(b.texto)}</span>
//       <span class="lc-badge lc-badge--cond-linha">Condição</span>
//     </div>
//   </div>`;
//   }
//   return `<div class="lc-lei__linha lc-lei__linha--${esc(tipo)}">${esc(b.texto)}</div>`;
// }
// 
// function artigoCardHtml(art, jaNarrados) {
//   if (art.ausente) {
//     return `<div class="lc-art enq-card">
//       <div class="lc-art__top">
//         <div class="lc-art__t">Art. ${esc(art.num)}</div>
//         ${badgeRedutor(art)}
//       </div>
//       ${atividadeHtml(art)}
//       <p class="txt muted">Texto do artigo não encontrado no arquivo da LC 214.</p>
//     </div>`;
//   }
// 
//   const tese = art.tese || null;
//   const incisoAlvo = incisoAncora(tese, art.condicoes);
//   const temIncisoNaLei = (art.blocos || []).some((b) => b.tipo === 'inciso');
//   const zonaCond = indicesZonaCondicao(art.blocos || [], art.num, {
//     inciso: art.condicoes?.inciso || incisoAlvo,
//     blocoId: art.condicoes?.blocoId || null,
//   });
//   let abriuNoInciso = false;
//   let abriuNoCnae = false;
// 
//   const linhas = (art.blocos || []).map((b, i) => {
//     if (b.tipo === 'nota') return blocoLinhaHtml(b);
// 
//     // Tese sai do trecho do cliente — nunca do caput se houver inciso âncora
//     if (tese && !abriuNoInciso && !abriuNoCnae) {
//       if (b.tipo === 'inciso' && incisoAlvo) {
//         const rom = romanoDaLinha(b.texto);
//         if (rom === incisoAlvo) {
//           abriuNoInciso = true;
//           return blocoLinhaHtml(b, { destaque: tese });
//         }
//       }
//       if (!incisoAlvo && !temIncisoNaLei && tese.cnae && linhaMencionaCnae(b.texto, tese.cnae)) {
//         abriuNoCnae = true;
//         return blocoLinhaHtml(b, { destaque: tese });
//       }
//     }
// 
//     // Não marcar como "condição" a mesma linha da tese
//     if (zonaCond.has(i) && !(abriuNoInciso && incisoAlvo && b.tipo === 'inciso' && romanoDaLinha(b.texto) === incisoAlvo)) {
//       // se ainda não abrimos e esta linha é o inciso alvo, preferir tese
//       if (tese && !abriuNoInciso && b.tipo === 'inciso' && incisoAlvo && romanoDaLinha(b.texto) === incisoAlvo) {
//         abriuNoInciso = true;
//         return blocoLinhaHtml(b, { destaque: tese });
//       }
//       return blocoLinhaHtml(b, { condicao: true });
//     }
//     return blocoLinhaHtml(b);
//   });
// 
//   // Fallback caput: SÓ se o artigo não tem inciso no corpo (tipo B: 130, 135…)
//   // ou se não achamos âncora nenhuma
//   if (tese && !abriuNoInciso && !abriuNoCnae) {
//     if (!temIncisoNaLei || !incisoAlvo) {
//       const idxArt = (art.blocos || []).findIndex((b) => b.tipo === 'artigo');
//       if (idxArt >= 0) {
//         linhas[idxArt] = blocoLinhaHtml(art.blocos[idxArt], { destaque: tese });
//       } else {
//         linhas.push(painelTeseHtml(tese));
//       }
//     } else {
//       // Tem inciso na lei e âncora definida, mas não casou — anexa tese no fim (não no caput)
//       linhas.push(painelTeseHtml(tese));
//     }
//   }
// 
//   const perfil = art.perfilNome
//     ? `<p class="lc-art__perfil">${esc(art.perfilNome)}</p>`
//     : '';
// 
//   const painelCond = painelCondicoesHtml(art.condicoes);
// 
//   return `<div class="lc-art enq-card${Number(art.receitaEmissao) > 0 ? ' lc-art--fat' : ' lc-art--cadastro'}">
//     <div class="lc-art__top">
//       <div class="lc-art__t">LC 214/2025 — Art. ${esc(art.num)}</div>
//       <div class="lc-art__badges">${badgeRedutor(art)}${tese ? badgeStatus(tese) : ''}</div>
//     </div>
//     ${atividadeHtml(art)}
//     ${perfil}
//     ${remissaoHtml(art.relacionados)}
//     ${painelComoChegamosHtml(art, jaNarrados)}
//     <p class="lc-art__lei-lab">Texto da lei</p>
//     <div class="lc-lei">${linhas.join('\n')}</div>
//     ${painelCond ? `<p class="lc-art__lei-lab">Checklist de comprovação</p>${painelCond}` : ''}
//   </div>`;
// }
// 
// /**
//  * @param {{ anexoLc214?: { artigos?: object[] } }} ctx
//  */
// function render(ctx = {}) {
//   const arts = ctx.anexoLc214?.artigos || [];
// 
//   if (!arts.length) {
//     return `<div class="bloco bloco-L1" data-bloco="L1">
//   <div class="sec">
//     <div class="lc-cap">Anexo LC 214</div>
//     <hr class="lc-cap-rule">
//     <p class="txt muted">Sem artigo específico mapeado para a emissão desta empresa neste momento.</p>
//   </div>
// </div>`;
//   }
// 
//   const comFat = arts.filter((a) => Number(a.receitaEmissao) > 0);
//   const semFat = arts.filter((a) => !(Number(a.receitaEmissao) > 0));
//   // Relato do método sai 1x por artigo, na 1ª aparição (com faturamento primeiro)
//   const jaNarrados = new Set();
//   const partes = [];
//   if (comFat.length) {
//     partes.push(`<p class="lc-sep-fat-lab">CNAEs com faturamento no período (${comFat.length})</p>`);
//     partes.push(comFat.map((a) => artigoCardHtml(a, jaNarrados)).join('\n'));
//   }
//   if (comFat.length && semFat.length) {
//     partes.push('<hr class="lc-sep-fat">');
//   }
//   if (semFat.length) {
//     partes.push(`<p class="lc-sep-fat-lab">Demais CNAEs do cadastro — sem faturamento no período (${semFat.length})</p>`);
//     partes.push(semFat.map((a) => artigoCardHtml(a, jaNarrados)).join('\n'));
//   }
// 
//   return `<div class="bloco bloco-L1" data-bloco="L1">
//   <div class="sec">
//     <div class="lc-cap">Anexo LC 214</div>
//     <hr class="lc-cap-rule">
//     ${partes.join('\n')}
//   </div>
// </div>`;
// }
// 
// module.exports = {
//   META,
//   render,
//   incisoAncora,
//   formatoCnae,
//   painelCondicoesHtml,
//   painelComoChegamosHtml,
// };
// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — um estudo jurídico por CNAE, alimentado só pela base auditada V3
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const fs = require('fs');
const path = require('path');
const { esc } = require('../tema-v3');
const Header = require('./H1-header');

const LEI_PATH = path.join(__dirname, '..', '..', '..', '..', 'data', 'base_legal', 'federal', 'LC_214_2025.txt');
let leiCache = null;

const META = {
  id: 'L1',
  titulo: 'Anexo LC 214',
  descricao: 'Texto legal, enquadramento auditado, tese e condições — um estudo por CNAE',
};

function leiTexto() {
  if (leiCache == null) leiCache = fs.readFileSync(LEI_PATH, 'utf8');
  return leiCache;
}

function artigoIntegral(numero) {
  const n = String(numero || '').replace(/\D/g, '');
  if (!n) return [];
  const inicio = new RegExp('^Art\\. ' + n + '\\b.*$', 'm').exec(leiTexto());
  if (!inicio) return [];
  const resto = leiTexto().slice(inicio.index + inicio[0].length);
  const fim = resto.search(/^Art\. /m);
  const bruto = (inicio[0] + '\n' + (fim < 0 ? resto : resto.slice(0, fim)))
    .replace(/\r/g, '')
    .replace(/\nCAP[IÍ]TULO[\s\S]*$/i, '')
    .replace(/\nSe[cç][aã]o\b[\s\S]*$/i, '')
    .replace(/Par[aá]grafo\s*\n\s*[uú]nico\./gi, 'Parágrafo único.')
    .replace(/([IVXLC]+)\s*[-–]\s*\n+/g, '$1 - ');
  const linhas = bruto.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const estrutural = (x) => /^(Art\.|§\s*\d|Par[aá]grafo\s+[uú]nico|[IVXLC]+\s*-|[a-e]\))/i.test(x);
  const out = [];
  for (const linha of linhas) {
    if (!out.length || estrutural(linha)) out.push(linha);
    else out[out.length - 1] = (out[out.length - 1] + ' ' + linha).replace(/\s+/g, ' ').trim();
  }
  return out;
}

function tipoLinha(linha) {
  if (/^Art\./i.test(linha)) return 'artigo';
  if (/^(§|Par[aá]grafo)/i.test(linha)) return 'paragrafo';
  if (/^[IVXLC]+\s*-/i.test(linha)) return 'inciso';
  if (/^[a-e]\)/i.test(linha)) return 'alinea';
  return 'texto';
}

function fator(card) {
  if (card.status === 'sem_redutor') return { redutor: false, reducao: 0 };
  const f = Number(card.fator);
  return { redutor: Number.isFinite(f) && f < 1, reducao: Number.isFinite(f) ? Math.round((1 - f) * 10000) / 100 : null };
}

function teseDoCard(card) {
  const r = card.resultadoAuditado || {};
  return String(r.tesev2 || r.porque || r.motivo || '').trim();
}

function paragrafosTese(texto) {
  if (!texto) return '<p class="lc-tese__p">A base auditada não possui tese narrativa específica para este CNAE. Aplica-se a regra geral dos arts. 14 e 16, sem redutor setorial identificado.</p>';
  return String(texto).split(/\n{2,}/).map((bloco) => {
    const linhas = bloco.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!linhas.length) return '';
    const cab = linhas[0];
    if (/^[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ0-9 ()/—-]{4,}:?$/.test(cab)) {
      return '<div class="lc-tese__sec"><div class="lc-tese__sec-t">' + esc(cab.replace(/:$/, '')) + '</div>'
        + linhas.slice(1).map((x) => '<p class="lc-tese__p">' + esc(x) + '</p>').join('') + '</div>';
    }
    return '<p class="lc-tese__p">' + esc(linhas.join(' ')) + '</p>';
  }).join('');
}

function artigoPrincipal(card) {
  if (card.artigos?.length) return String(card.artigos[0]);
  throw new Error(`DOCUMENTO_V3_L1_ARTIGO_AUSENTE: ${card.atividade?.codigo || 'sem_cnae'}`);
}

function artigosPrincipais(card) {
  const artigos = [...new Set((card.artigos || []).map(String).filter((x) => /^\d+$/.test(x)))];
  return artigos.length ? artigos : [artigoPrincipal(card)];
}

function statusClasse(card) {
  if (card.status === 'entra') return 'entra';
  if (card.status === 'duvida' || card.status === 'pendente') return 'duvida';
  if (card.status === 'sem_redutor') return 'padrao';
  throw new Error(`DOCUMENTO_V3_L1_STATUS_INVALIDO: ${card.status || 'ausente'}`);
}

function statusBadge(card) {
  if (card.status === 'entra') return 'Classificado com redutor';
  if (card.status === 'duvida') return 'Dúvida';
  if (card.status === 'pendente') return 'Pendente';
  return 'Classificado sem redutor setorial';
}

function incisoNormalizado(valor) {
  const inciso = String(valor || '').trim().toUpperCase();
  return /^[IVXLC]+$/.test(inciso) ? inciso : null;
}

function incisoDaLinha(linha) {
  const match = String(linha || '').trim().match(/^([IVXLC]+)\s*[-–]/i);
  return match ? match[1].toUpperCase() : null;
}

function teseHtml(card, status) {
  const tese = teseDoCard(card);
  return '<div class="lc-tese lc-tese--' + status + '" data-tese-ancora="' + esc(incisoNormalizado(card.inciso) || 'artigo') + '"><div class="lc-tese__rail"></div><div class="lc-tese__box">'
    + '<div class="lc-tese__top"><div class="lc-tese__tit">' + (status === 'duvida' ? 'Por que está em dúvida' : status === 'entra' ? 'Por que pode se enquadrar' : 'Por que fica sem redutor setorial') + '</div>'
    + '<span class="lc-tese__fonte">Base auditada V3</span></div>'
    + '<div class="lc-tese__meta">CNAE é evidência de ligação. A operação e os requisitos legais confirmam o tratamento.</div>'
    + '<div class="lc-tese__body">' + paragrafosTese(tese) + '</div></div></div>';
}

function textoLeiComTese(card, linhasLei, status) {
  const incisoAlvo = incisoNormalizado(card.inciso);
  let teseInserida = false;
  const linhas = linhasLei.map((linha) => {
    const html = '<p class="lc-lei__linha lc-lei__linha--' + tipoLinha(linha) + '">' + esc(linha) + '</p>';
    if (!teseInserida && incisoAlvo && incisoDaLinha(linha) === incisoAlvo) {
      teseInserida = true;
      return html + teseHtml(card, status);
    }
    return html;
  });
  if (!teseInserida) linhas.push(teseHtml(card, status));
  return linhas.join('');
}

function condicoes(card) {
  const r = card.resultadoAuditado || {};
  const valores = [];
  const add = (x) => {
    const t = String(typeof x === 'object' ? (x.texto || x.rotulo || '') : x || '').trim();
    if (t && !valores.includes(t) && !/^Competência entre /i.test(t)) valores.push(t);
  };
  (r.exigencias || []).forEach((exigencia) => {
    if (exigencia?.veredicto !== 'provado') add(exigencia?.rotulo);
  });
  (r.pedidosDeProva || []).forEach((pedido) => add(pedido?.pergunta));
  return valores;
}

function renderCard(card) {
  const artigos = artigosPrincipais(card);
  const linhasLei = artigos.flatMap((numero, indice) => [
    ...(indice ? [`Fundamento complementar — art. ${numero}`] : []),
    ...artigoIntegral(numero),
  ]);
  const tituloArtigos = artigos.length === 1 ? `Art. ${artigos[0]}` : `Arts. ${artigos.join(' e ')}`;
  const info = fator(card);
  const status = statusClasse(card);
  const codigo = card.atividade?.codigo || '';
  const descricao = card.atividade?.descricao || card.resultadoAuditado?.concla || '';
  const gates = condicoes(card);
  const rotulo = info.redutor
    ? 'Redutor setorial' + (info.reducao != null ? ' · −' + String(info.reducao).replace('.', ',') + '%' : '')
    : 'Alíquota-padrão';
  return '<article class="lc-art lc-art--' + status + '">'
    + '<div class="lc-art__top"><div class="lc-art__t">LC 214/2025 · ' + esc(tituloArtigos) + '</div>'
    + '<div class="lc-art__badges"><span class="lc-badge lc-badge--' + status + '">' + esc(statusBadge(card)) + '</span></div></div>'
    + '<div class="lc-art__ativ"><div class="lc-art__ativ-row"><span class="lc-art__ativ-lab">Atividade analisada</span>'
    + '<span class="lc-badge ' + (info.redutor ? 'lc-badge--redutor' : 'lc-badge--padrao') + '">' + esc(rotulo) + '</span></div>'
    + '<div class="lc-art__ativ-cnae">' + esc(codigo || 'Sem CNAE') + '</div>'
    + (descricao ? '<p class="lc-art__ativ-nome">' + esc(descricao) + '</p>' : '') + '</div>'
    + '<div class="lc-art__lei-lab">Texto integral da lei</div>'
    + '<div class="lc-lei">' + (linhasLei.length ? textoLeiComTese(card, linhasLei, status)
      : '<p class="txt muted">Texto do artigo não localizado na consolidação local.</p>') + '</div>'
    + (gates.length ? '<div class="lc-cond"><div class="lc-cond__top"><div class="lc-cond__tit">O que o contador confirma</div></div>'
      + '<ol class="lc-cond__ol">' + gates.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ol></div>' : '')
    + '</article>';
}

function render(ctx = {}) {
  const cards = ctx.enquadramentoLegal?.cards || [];
  if (!ctx.enquadramentoLegal) throw new Error('DOCUMENTO_V3_L1_BASE_AUSENTE');
  const cabecalho = Header.render({ ...ctx, tagTitulo: 'ANEXO LC 214', tagSub: 'TEXTO DA LEI · REDUTORES' });
  return '<div class="rt3-bloco bloco-L1 rt3-quebra" data-bloco="L1"><div class="lc-page-header">' + cabecalho + '</div><div class="sec">'
    + '<div class="lc-cap">Anexo LC 214</div><hr class="lc-cap-rule">'
    + '<p class="txt">Estudo jurídico por atividade cadastral, com texto legal e dados da base auditada. A conclusão depende da operação e das comprovações indicadas.</p>'
    + (cards.length ? cards.map(renderCard).join('') : '<p class="txt muted">Nenhum CNAE cadastrado para análise.</p>')
    + '</div></div>';
}

function css() {
  return `
.bloco-L1 .lc-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733))}
.bloco-L1 .lc-page-header{margin:-20px -20px 18px}
.bloco-L1 .lc-cap-rule{border:0;border-top:1.5px solid var(--brand,var(--navy,#15223f));margin:0 auto 14px;width:220px}
.bloco-L1 .lc-art{margin:12px 0 0;padding:12px 14px;border:1px solid #e1e5eb;border-radius:8px;background:#fbfcfd}
.bloco-L1 .lc-art--entra{border-color:#cfe6d8}
.bloco-L1 .lc-art--duvida{border-color:#e0cc3a;background:#fffceb}
.bloco-L1 .lc-art__top{margin:0 0 6px}
.bloco-L1 .lc-art__top,.bloco-L1 .lc-art__ativ-row,.bloco-L1 .lc-tese__top,.bloco-L1 .lc-cond__top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.bloco-L1 .lc-art__badges{display:flex;align-items:center;justify-content:flex-end;gap:4px;flex-wrap:wrap}
.bloco-L1 .lc-art__t,.bloco-L1 .lc-tese__tit,.bloco-L1 .lc-cond__tit{font-size:10.5px;font-weight:800;color:var(--ink,#1f2733)}
.bloco-L1 .lc-art__ativ{margin:8px 0 10px;padding:10px 12px;background:#f6f7f9;border:1.5px solid var(--line,#e6e8ec);border-left:4px solid var(--brand,var(--navy,#15223f));border-radius:8px}
.bloco-L1 .lc-art__ativ-lab,.bloco-L1 .lc-art__lei-lab,.bloco-L1 .lc-tese__sec-t{font-size:8px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--muted,#5a6473)}
.bloco-L1 .lc-art__ativ-cnae{font-size:15px;font-weight:800;color:var(--ink,#1f2733)}
.bloco-L1 .lc-art__ativ-nome{margin:3px 0 0;font-size:9.5px;color:var(--muted,#5a6473)}
.bloco-L1 .lc-badge{display:inline-block;font-size:7px;font-weight:800;letter-spacing:.3px;text-transform:uppercase;border-radius:4px;padding:2px 7px}
.bloco-L1 .lc-badge--entra,.bloco-L1 .lc-badge--redutor{color:#1b6b3a;background:#d8f0e2;border:1px solid #8fcdb0}
.bloco-L1 .lc-badge--duvida{color:#7a6410;background:#f5e87a;border:1px solid #e0cc3a}
.bloco-L1 .lc-badge--padrao{color:#1a4f8a;background:#d6e8f8;border:1px solid #7eb0d9}
.bloco-L1 .lc-lei{margin:4px 0 0}
.bloco-L1 .lc-lei__linha{font-size:9.5px;line-height:1.45;margin:0 0 5px;padding:0 0 0 8px;border-left:2px solid #e8ecf1}
.bloco-L1 .lc-lei__linha--artigo{font-size:10px;font-weight:800;border-left-color:var(--brand,var(--navy,#15223f));padding-left:10px;margin-bottom:8px}
.bloco-L1 .lc-lei__linha--paragrafo{font-weight:700;border-left-color:var(--gold,#c6a23a)}
.bloco-L1 .lc-lei__linha--inciso{padding:3px 6px 3px 14px;border-left-color:var(--gold,#c6a23a);background:#fff;border-radius:0 4px 4px 0}
.bloco-L1 .lc-lei__linha--alinea{padding-left:22px;font-size:9px;color:#2a3340;border-left-color:#d5dbe6}
.bloco-L1 .lc-tese{display:grid;grid-template-columns:12px minmax(0,1fr);margin:10px 0 0;color:#1a4f8a}
.bloco-L1 .lc-tese--padrao{color:#1a4f8a}.bloco-L1 .lc-tese--entra{color:#1b6b3a}.bloco-L1 .lc-tese--duvida{color:#c6a23a}
.bloco-L1 .lc-tese__rail{position:relative}.bloco-L1 .lc-tese__rail:before{content:"";position:absolute;left:4px;top:0;bottom:12px;width:2px;background:currentColor;opacity:.55}
.bloco-L1 .lc-tese__rail:after{content:"";position:absolute;left:4px;bottom:8px;width:10px;height:10px;border-left:2px solid currentColor;border-bottom:2px solid currentColor;border-radius:0 0 0 3px;opacity:.85}
.bloco-L1 .lc-tese__box{border:1px solid #b7d0e8;border-radius:8px;background:#fff;padding:11px 12px}
.bloco-L1 .lc-tese--padrao .lc-tese__box{border-color:#7eb0d9;background:#f3f8fc}
.bloco-L1 .lc-tese--entra .lc-tese__box{border-color:#8fcdb0;background:#f4fbf7}
.bloco-L1 .lc-tese--duvida .lc-tese__box{border-color:#e0cc3a;background:#fffceb}
.bloco-L1 .lc-tese__meta{font-size:8.5px;color:var(--muted,#5a6473);margin:0 0 9px;padding-bottom:7px;border-bottom:1px solid #e1e5eb}
.bloco-L1 .lc-tese__body,.bloco-L1 .lc-tese__p{font-size:9px;line-height:1.5;color:var(--ink,#1f2733)}
.bloco-L1 .lc-tese__p{margin:0 0 7px}.bloco-L1 .lc-tese__sec{margin:0 0 9px}
.bloco-L1 .lc-tese__fonte{font-size:7.5px;font-weight:700;text-transform:uppercase;color:#1a4f8a;background:#e8f1fa;border:1px solid #b7d0e8;border-radius:999px;padding:1px 6px}
.bloco-L1 .lc-cond{margin:8px 0 0;padding:10px 12px;border:1px solid #b7d0ea;border-radius:8px;background:#f3f8fc}
.bloco-L1 .lc-cond__ol{margin:6px 0 0 18px;padding:0}.bloco-L1 .lc-cond__ol li{font-size:8.5px;line-height:1.4;margin:0 0 4px;color:#2a3340}
`.trim();
}

module.exports = {
  META, render, css, artigoIntegral, renderCard, paragrafosTese,
  artigoPrincipal, artigosPrincipais, incisoNormalizado, incisoDaLinha, textoLeiComTese,
};
