'use client';

import { camposPendentesDefis, contarPendentes } from '@/utils/defisPendentes';

function cloneRascunho(r) {
  if (!r) return null;
  return JSON.parse(JSON.stringify(r));
}

function labelFonteDespesa(fonte) {
  const map = {
    dre: 'DRE contabilidade',
    lancamentos_prolabore: 'Lançamentos pró-labore',
    prolabore_folha: 'Folha / pró-labore',
    zerado: 'Sem dados',
    sem_lancamentos: 'Sem lançamentos',
  };
  return map[fonte] || fonte || '—';
}

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function parseMoedaInput(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim();
  if (!s) return 0;
  if (s.includes(',')) {
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isNaN(n) ? 0 : n;
  }
  const n = Number(s);
  return Number.isNaN(n) ? 0 : n;
}

function formatMoedaCampo(v) {
  const n = parseMoedaInput(v);
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function handleMoedaDigitos(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return 0;
  return Number(digits) / 100;
}

function CampoMoeda({ label, value, onChange, hint, pendente, compact }) {
  const input = (
    <div className={`sn-ecac-moeda${compact ? ' sn-ecac-moeda--compact' : ''}`}>
      <span className="sn-ecac-moeda__prefix" aria-hidden>
        R$
      </span>
      <input
        className={`sn-ecac-input sn-ecac-input--moeda${pendente ? ' sn-defis__input--pendente' : ''}`}
        type="text"
        inputMode="decimal"
        value={formatMoedaCampo(value)}
        onChange={(e) => onChange(handleMoedaDigitos(e.target.value))}
      />
    </div>
  );
  if (compact || !label) return input;
  return (
    <label className={`sn-defis__campo${pendente ? ' sn-defis__campo--pendente' : ''}`}>
      <span>{label}</span>
      {hint && <small className="sn-defis__hint">{hint}</small>}
      {input}
    </label>
  );
}

function CampoInt({ label, value, onChange, pendente }) {
  return (
    <label className={`sn-defis__campo${pendente ? ' sn-defis__campo--pendente' : ''}`}>
      <span>{label}</span>
      <input
        className={`sn-ecac-input${pendente ? ' sn-defis__input--pendente' : ''}`}
        type="number"
        min="0"
        step="1"
        value={value ?? 0}
        onChange={(e) => onChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
      />
    </label>
  );
}

function TabelaIss({
  titulo,
  modo = 'iss',
  rows,
  onChange,
  onAdd,
  onRemove,
  ufPadrao = 'SP',
  munPadrao = '7107',
}) {
  return (
    <div className="sn-defis__lista-editor">
      <div className="sn-defis__lista-editor-head">
        <h4 className="sn-defis__subtitulo">{titulo}</h4>
        <button type="button" className="fis-btn fis-btn--secondary sn-defis__btn-sm" onClick={onAdd}>
          + Linha
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="apu-hint">Nenhum registro — informe zero ou adicione linha se aplicável.</p>
      ) : (
        <div className="sn-defis__table-wrap">
          <table className="sn-defis__table">
            <thead>
              <tr>
                <th>UF</th>
                {modo === 'iss' && <th>Cód. município (TOM)</th>}
                <th>Valor</th>
                {modo === 'operacao' && <th>Tipo op.</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={idx}>
                  <td>
                    <input
                      className="sn-ecac-input sn-defis__input-sm"
                      maxLength={2}
                      value={row.uf || ''}
                      onChange={(e) =>
                        onChange(idx, { ...row, uf: e.target.value.toUpperCase().slice(0, 2) })
                      }
                    />
                  </td>
                  {modo === 'iss' && (
                    <td>
                      <input
                        className="sn-ecac-input sn-defis__input-sm"
                        maxLength={4}
                        value={row.codMunicipio || ''}
                        onChange={(e) =>
                          onChange(idx, {
                            ...row,
                            codMunicipio: e.target.value.replace(/\D/g, '').slice(0, 4),
                          })
                        }
                      />
                    </td>
                  )}
                  <td>
                    <input
                      className="sn-ecac-input sn-defis__input-sm"
                      type="number"
                      min="0"
                      step="0.01"
                      value={row.valor ?? 0}
                      onChange={(e) =>
                        onChange(idx, { ...row, valor: Number(e.target.value) || 0 })
                      }
                    />
                  </td>
                  {modo === 'operacao' && (
                    <td>
                      <input
                        className="sn-ecac-input sn-defis__input-sm"
                        type="number"
                        min="1"
                        max="9"
                        value={row.tipoOperacao ?? 1}
                        onChange={(e) =>
                          onChange(idx, { ...row, tipoOperacao: Number(e.target.value) || 1 })
                        }
                      />
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="fis-btn fis-btn--secondary sn-defis__btn-sm"
                      onClick={() => onRemove(idx)}
                    >
                      Remover
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function PgdasDefisForm({ rascunho, onChange }) {
  if (!rascunho) return null;

  const emp = rascunho.empresa || {};
  const est = emp.estabelecimentos?.[0] || {};
  const socios = emp.socios || [];
  const pctSocios = socios.reduce((s, x) => s + Number(x.participacaoCapitalSocial || 0), 0);

  function patch(fn) {
    onChange((prev) => {
      const next = cloneRascunho(prev);
      fn(next);
      return next;
    });
  }

  function setEmpresa(campo, valor) {
    patch((n) => {
      n.empresa[campo] = valor;
    });
  }

  function setEst(campo, valor) {
    patch((n) => {
      if (!n.empresa.estabelecimentos?.[0]) n.empresa.estabelecimentos = [{}];
      n.empresa.estabelecimentos[0][campo] = valor;
      if (campo === 'totalEntradas' && n.memoria) {
        n.memoria.receitaConfirmada = true;
      }
    });
  }

  function setListaEst(campo, rows) {
    setEst(campo, rows);
  }

  function editListaEst(campo, idx, row) {
    patch((n) => {
      const lista = [...(n.empresa.estabelecimentos[0][campo] || [])];
      lista[idx] = row;
      n.empresa.estabelecimentos[0][campo] = lista;
    });
  }

  function addListaEst(campo, vazio) {
    patch((n) => {
      const lista = [...(n.empresa.estabelecimentos[0][campo] || []), vazio];
      n.empresa.estabelecimentos[0][campo] = lista;
    });
  }

  function removeListaEst(campo, idx) {
    patch((n) => {
      const lista = (n.empresa.estabelecimentos[0][campo] || []).filter((_, i) => i !== idx);
      n.empresa.estabelecimentos[0][campo] = lista;
    });
  }

  function setSocio(idx, campo, valor) {
    patch((n) => {
      const s = [...(n.empresa.socios || [])];
      s[idx] = { ...s[idx], [campo]: valor };
      if (campo === 'cpf') {
        const dig = String(valor).replace(/\D/g, '').slice(0, 11);
        s[idx].cpf = dig;
        s[idx].cpfValido = dig.length === 11;
      }
      n.empresa.socios = s;
    });
  }

  const issRows = est.issRetidosFonte || [];
  const opInter = est.operacoesInterestaduais || [];
  const srvCom = est.prestacoesServicoComunicacao || [];
  const srvTrans = est.prestacoesServicoTransporte || [];
  const pendentes = camposPendentesDefis(rascunho);
  const qtdPendentes = pendentes.size;

  return (
    <div className="sn-defis__form">
      {qtdPendentes > 0 && (
        <p className="sn-defis__legenda-pendente">
          {qtdPendentes} campo{qtdPendentes > 1 ? 's' : ''} em vermelho — preencher ou corrigir antes de transmitir.
        </p>
      )}

      <dl className="sn-defis__meta">
        <div>
          <dt>Receita anual</dt>
          <dd>{formatMoeda(rascunho.memoria?.receitaTotal ?? est.totalEntradas)}</dd>
        </div>
        <div>
          <dt>Pró-labore anual</dt>
          <dd>{formatMoeda(rascunho.prolabore?.total ?? rascunho.memoria?.prolaboreTotal)}</dd>
        </div>
        <div>
          <dt>ISS retido</dt>
          <dd>{formatMoeda(rascunho.issRetido?.total ?? rascunho.memoria?.issRetidoTotal)}</dd>
        </div>
        <div>
          <dt>Despesas (fonte)</dt>
          <dd>{labelFonteDespesa(rascunho.memoria?.despesaFonte)}</dd>
        </div>
        <div>
          <dt>Lançamentos contábeis</dt>
          <dd>
            {rascunho.memoria?.contabilidade?.temLancamentos
              ? `${rascunho.memoria.contabilidade.qtdLancamentos} no ano`
              : 'Nenhum — feche contabilidade ou informe manualmente'}
          </dd>
        </div>
      </dl>

      <section className="sn-defis__secao">
        <h3 className="fis-sectiontitle">Identificação</h3>
        <div className="sn-defis__campos">
          <label className="sn-defis__campo sn-defis__campo--check">
            <input
              type="checkbox"
              checked={Number(rascunho.inatividade) === 1}
              onChange={(e) =>
                patch((n) => {
                  n.inatividade = e.target.checked ? 1 : 0;
                })
              }
            />
            <span>Empresa inativa no ano-calendário</span>
          </label>
        </div>
      </section>

      <section className="sn-defis__secao">
        <h3 className="fis-sectiontitle">Empresa (matriz)</h3>
        <div className="sn-defis__campos">
          <CampoMoeda label="Ganhos de capital" value={emp.ganhoCapital} onChange={(v) => setEmpresa('ganhoCapital', v)} />
          <CampoInt
            label="Empregados — início do ano"
            value={emp.qtdEmpregadoInicial}
            onChange={(v) => setEmpresa('qtdEmpregadoInicial', v)}
          />
          <CampoInt
            label="Empregados — fim do ano"
            value={emp.qtdEmpregadoFinal}
            onChange={(v) => setEmpresa('qtdEmpregadoFinal', v)}
          />
          <CampoMoeda
            label="Lucro contábil"
            hint="Opcional — só se escrituração contábil exigir"
            value={emp.lucroContabil == null ? 0 : emp.lucroContabil}
            onChange={(v) => setEmpresa('lucroContabil', v > 0 ? v : null)}
          />
          <CampoMoeda
            label="Receita exportação direta"
            value={emp.receitaExportacaoDireta}
            onChange={(v) => setEmpresa('receitaExportacaoDireta', v)}
          />
          <CampoMoeda
            label="Ganhos renda variável"
            value={emp.ganhoRendaVariavel}
            onChange={(v) => setEmpresa('ganhoRendaVariavel', v)}
          />
          <CampoMoeda
            label="Participação cotas tesouraria (%)"
            value={emp.participacaoCotasTesouraria}
            onChange={(v) => setEmpresa('participacaoCotasTesouraria', v)}
          />
        </div>
      </section>

      <section className="sn-defis__secao">
        <h3 className="fis-sectiontitle">Estabelecimento — receitas e despesas</h3>
        <div className="sn-defis__campos">
          <CampoMoeda
            label="Total entradas"
            value={est.totalEntradas}
            pendente={pendentes.has('estabelecimento.totalEntradas')}
            onChange={(v) => setEst('totalEntradas', v)}
          />
          <CampoMoeda
            label="Total despesas"
            value={est.totalDespesas}
            pendente={pendentes.has('estabelecimento.totalDespesas')}
            onChange={(v) => setEst('totalDespesas', v)}
          />
          <CampoMoeda
            label="Aquisições mercado interno"
            value={est.aquisicoesMercadoInterno}
            onChange={(v) => setEst('aquisicoesMercadoInterno', v)}
          />
          <CampoMoeda label="Importações" value={est.importacoes} onChange={(v) => setEst('importacoes', v)} />
          <CampoMoeda
            label="Entradas por transferência"
            value={est.totalEntradasPorTransferencia}
            onChange={(v) => setEst('totalEntradasPorTransferencia', v)}
          />
          <CampoMoeda
            label="Saídas por transferência"
            value={est.totalSaidasPorTransferencia}
            onChange={(v) => setEst('totalSaidasPorTransferencia', v)}
          />
          <CampoMoeda
            label="Devoluções de vendas"
            value={est.totalDevolucoesVendas}
            onChange={(v) => setEst('totalDevolucoesVendas', v)}
          />
          <CampoMoeda
            label="Devoluções de compras"
            value={est.totalDevolucoesCompras}
            onChange={(v) => setEst('totalDevolucoesCompras', v)}
          />
        </div>
      </section>

      <section className="sn-defis__secao">
        <h3 className="fis-sectiontitle">Estabelecimento — estoque e caixa</h3>
        <div className="sn-defis__campos">
          <CampoMoeda
            label="Estoque inicial"
            hint="ICMS — serviço puro informe 0"
            value={est.estoqueInicial}
            onChange={(v) => setEst('estoqueInicial', v)}
          />
          <CampoMoeda label="Estoque final" value={est.estoqueFinal} onChange={(v) => setEst('estoqueFinal', v)} />
          <CampoMoeda label="Saldo caixa/banco inicial" value={est.saldoCaixaInicial} onChange={(v) => setEst('saldoCaixaInicial', v)} />
          <CampoMoeda label="Saldo caixa/banco final" value={est.saldoCaixaFinal} onChange={(v) => setEst('saldoCaixaFinal', v)} />
        </div>
      </section>

      <section className="sn-defis__secao">
        <h3 className="fis-sectiontitle">ISS retido na fonte (por município)</h3>
        <TabelaIss
          titulo="ISS retido"
          rows={issRows}
          onChange={(idx, row) => editListaEst('issRetidosFonte', idx, row)}
          onAdd={() =>
            addListaEst('issRetidosFonte', {
              uf: rascunho.uf || 'SP',
              codMunicipio: rascunho.codMunicipio || '7107',
              valor: 0,
            })
          }
          onRemove={(idx) => removeListaEst('issRetidosFonte', idx)}
        />
      </section>

      <section className="sn-defis__secao">
        <h3 className="fis-sectiontitle">Operações interestaduais</h3>
        <TabelaIss
          titulo="Operações interestaduais"
          modo="operacao"
          rows={opInter}
          onChange={(idx, row) => editListaEst('operacoesInterestaduais', idx, row)}
          onAdd={() => addListaEst('operacoesInterestaduais', { uf: 'SP', valor: 0, tipoOperacao: 1 })}
          onRemove={(idx) => removeListaEst('operacoesInterestaduais', idx)}
        />
      </section>

      <details className="sn-defis__details">
        <summary>Serviços de comunicação e transporte</summary>
        <TabelaIss
          titulo="Prestação serviços comunicação"
          rows={srvCom}
          onChange={(idx, row) => editListaEst('prestacoesServicoComunicacao', idx, row)}
          onAdd={() =>
            addListaEst('prestacoesServicoComunicacao', {
              uf: rascunho.uf || 'SP',
              codMunicipio: rascunho.codMunicipio || '7107',
              valor: 0,
            })
          }
          onRemove={(idx) => removeListaEst('prestacoesServicoComunicacao', idx)}
        />
        <TabelaIss
          titulo="Prestação serviços transporte"
          rows={srvTrans}
          onChange={(idx, row) => editListaEst('prestacoesServicoTransporte', idx, row)}
          onAdd={() =>
            addListaEst('prestacoesServicoTransporte', {
              uf: rascunho.uf || 'SP',
              codMunicipio: rascunho.codMunicipio || '7107',
              valor: 0,
            })
          }
          onRemove={(idx) => removeListaEst('prestacoesServicoTransporte', idx)}
        />
      </details>

      <section className={`sn-defis__secao${pendentes.has('socios') ? ' sn-defis__secao--pendente' : ''}`}>
        <h3 className="fis-sectiontitle">Sócios — rendimentos e participação</h3>
        <p className="sn-defis__nota-socios">
          Tributável = pró-labore e pagamentos tributáveis pagos no ano. Isento = pagamentos isentos por lei
          (não é percentual sobre o faturamento).
        </p>
        {Math.abs(pctSocios - 100) > 0.05 && (
          <p className="fis-error">Participação total: {pctSocios.toFixed(2)}% — deve ser 100%.</p>
        )}
        <div className="sn-defis__table-wrap">
          <table className="sn-defis__table">
            <thead>
              <tr>
                <th>CPF</th>
                <th>Nome</th>
                <th>Rend. isentos</th>
                <th>Rend. tributáveis</th>
                <th>IR retido fonte</th>
                <th>Participação %</th>
              </tr>
            </thead>
            <tbody>
              {socios.map((s, idx) => (
                <tr key={`${s.cpf}-${idx}`}>
                  <td>
                    <input
                      className={`sn-ecac-input sn-defis__input-sm${pendentes.has(`socios.${idx}.cpf`) ? ' sn-defis__input--pendente' : ''}`}
                      type="text"
                      inputMode="numeric"
                      maxLength={11}
                      value={s.cpf ?? ''}
                      placeholder="11 dígitos"
                      onChange={(e) => setSocio(idx, 'cpf', e.target.value)}
                    />
                  </td>
                  <td>{s.nome || '—'}</td>
                  <td>
                    <CampoMoeda
                      compact
                      label=""
                      value={s.rendimentosIsentos ?? 0}
                      onChange={(v) => setSocio(idx, 'rendimentosIsentos', v)}
                    />
                  </td>
                  <td>
                    <CampoMoeda
                      compact
                      label=""
                      value={s.rendimentosTributaveis ?? 0}
                      pendente={pendentes.has(`socios.${idx}.rendimentosTributaveis`)}
                      onChange={(v) => setSocio(idx, 'rendimentosTributaveis', v)}
                    />
                  </td>
                  <td>
                    <CampoMoeda
                      compact
                      label=""
                      value={s.irRetidoFonte ?? 0}
                      onChange={(v) => setSocio(idx, 'irRetidoFonte', v)}
                    />
                  </td>
                  <td>
                    <input
                      className="sn-ecac-input sn-defis__input-sm"
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={s.participacaoCapitalSocial ?? 0}
                      onChange={(e) => setSocio(idx, 'participacaoCapitalSocial', Number(e.target.value))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <details className="sn-defis__details">
        <summary>Exportação e situação especial</summary>
        <div className="sn-defis__lista-editor">
          <div className="sn-defis__lista-editor-head">
            <h4 className="sn-defis__subtitulo">Receitas via comercial exportadora</h4>
            <button
              type="button"
              className="fis-btn fis-btn--secondary sn-defis__btn-sm"
              onClick={() =>
                patch((n) => {
                  n.empresa.comerciaisExportadoras = [
                    ...(n.empresa.comerciaisExportadoras || []),
                    { cnpjCompleto: '', valor: 0 },
                  ];
                })
              }
            >
              + Linha
            </button>
          </div>
          {(emp.comerciaisExportadoras || []).length === 0 ? (
            <p className="apu-hint">Nenhuma — padrão zero.</p>
          ) : (
            <div className="sn-defis__table-wrap">
              <table className="sn-defis__table">
                <thead>
                  <tr>
                    <th>CNPJ exportadora</th>
                    <th>Valor</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(emp.comerciaisExportadoras || []).map((c, idx) => (
                    <tr key={idx}>
                      <td>
                        <input
                          className="sn-ecac-input"
                          maxLength={14}
                          value={c.cnpjCompleto || ''}
                          onChange={(e) =>
                            patch((n) => {
                              const lista = [...(n.empresa.comerciaisExportadoras || [])];
                              lista[idx] = {
                                ...lista[idx],
                                cnpjCompleto: e.target.value.replace(/\D/g, '').slice(0, 14),
                              };
                              n.empresa.comerciaisExportadoras = lista;
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          className="sn-ecac-input sn-defis__input-sm"
                          type="number"
                          min="0"
                          step="0.01"
                          value={c.valor ?? 0}
                          onChange={(e) =>
                            patch((n) => {
                              const lista = [...(n.empresa.comerciaisExportadoras || [])];
                              lista[idx] = { ...lista[idx], valor: Number(e.target.value) || 0 };
                              n.empresa.comerciaisExportadoras = lista;
                            })
                          }
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="fis-btn fis-btn--secondary sn-defis__btn-sm"
                          onClick={() =>
                            patch((n) => {
                              n.empresa.comerciaisExportadoras = (
                                n.empresa.comerciaisExportadoras || []
                              ).filter((_, i) => i !== idx);
                            })
                          }
                        >
                          Remover
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="sn-defis__campos">
          <CampoInt
            label="Situação especial — tipo evento"
            value={rascunho.situacaoEspecial?.tipoEvento ?? 0}
            onChange={(v) =>
              patch((n) => {
                n.situacaoEspecial = v > 0 ? { ...(n.situacaoEspecial || {}), tipoEvento: v } : null;
              })
            }
          />
          <CampoInt
            label="Situação especial — data (AAAAMMDD)"
            value={rascunho.situacaoEspecial?.dataEvento ?? 0}
            onChange={(v) =>
              patch((n) => {
                if (!n.situacaoEspecial?.tipoEvento) return;
                n.situacaoEspecial = { ...n.situacaoEspecial, dataEvento: v };
              })
            }
          />
        </div>
      </details>
    </div>
  );
}

export function validarRascunhoDefis(rascunho) {
  if (contarPendentes(rascunho) > 0) return ['pendentes'];
  const erros = [];
  const socios = rascunho?.empresa?.socios || [];
  const pct = socios.reduce((s, x) => s + Number(x.participacaoCapitalSocial || 0), 0);
  if (!socios.length) erros.push('Cadastre ao menos um sócio.');
  if (socios.some((s) => String(s.cpf || '').replace(/\D/g, '').length !== 11)) {
    erros.push('CPF de todos os sócios deve ter 11 dígitos.');
  }
  if (Math.abs(pct - 100) > 0.05) erros.push(`Participação dos sócios: ${pct.toFixed(2)}% (deve ser 100%).`);
  const est = rascunho?.empresa?.estabelecimentos?.[0];
  if (!est?.cnpjCompleto) erros.push('Estabelecimento sem CNPJ.');
  return erros;
}
