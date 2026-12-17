'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';
import { useAuth } from '@/contexts/AuthContext';
import AgendaObrigacoesTable from '@/components/Agenda/AgendaObrigacoesTable';
import {
  calcProximoPrazoDia,
  getDiaDisplay,
} from '@/components/Agenda/agendaUtils';
import '@/app/fiscal-modulos.css';
import '@/app/agenda/agenda.css';

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

export default function DashboardEntregas() {
  const { token } = useAuth();
  const hoje = new Date();
  const [ano, setAno] = useState(hoje.getFullYear());
  const [mes, setMes] = useState(hoje.getMonth() + 1);
  const [obrigacoes, setObrigacoes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [solicitando, setSolicitando] = useState(false);
  const [shareMsg, setShareMsg] = useState('');
  const [agendaExpandida, setAgendaExpandida] = useState(false);

  const proximoDia = useMemo(
    () => calcProximoPrazoDia(obrigacoes, hoje, ano, mes),
    [obrigacoes, ano, mes, hoje]
  );

  const carregarAgenda = useCallback(() => {
    setLoading(true);
    setErro('');
    return fetch(getApiUrl(`/api/agenda/mes?year=${ano}&month=${mes}&origem=declaracoes`), {
      headers: getApiHeaders(),
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Erro ao carregar agenda.');
        return json;
      })
      .then((json) => setObrigacoes(json.obrigacoes || []))
      .catch((e) => {
        setObrigacoes([]);
        setErro(e.message || 'Erro ao carregar.');
      })
      .finally(() => setLoading(false));
  }, [ano, mes]);

  useEffect(() => {
    carregarAgenda();
  }, [carregarAgenda]);

  useEffect(() => {
    setAgendaExpandida(false);
  }, [ano, mes]);

  const diaHoje = hoje.getDate();
  const mesAtual = hoje.getMonth() + 1;
  const anoAtual = hoje.getFullYear();
  const ehMesCorrente = ano === anoAtual && mes === mesAtual;
  const obrigacoesVisiveis = agendaExpandida ? obrigacoes : obrigacoes.slice(0, 7);
  const obrigacoesOcultas = Math.max(0, obrigacoes.length - obrigacoesVisiveis.length);

  const handleSolicitar = useCallback(async () => {
    setSolicitando(true);
    setErro('');
    setAviso('');
    setShareMsg('');
    try {
      const res = await fetch(getApiUrl('/api/agenda/solicitar'), {
        method: 'POST',
        headers: getApiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ year: ano, month: mes }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) {
        // Já existe uma importação em andamento (lock single-flight do backend) — informativo, não é erro.
        setAviso(data.error || 'Já existe uma importação de agenda em andamento. Aguarde.');
        return;
      }
      if (!res.ok) throw new Error(data.error || data.detalhe || 'Erro ao solicitar agenda');
      if (data.parcial && data.aviso) {
        setAviso(data.aviso);
      } else {
        setShareMsg(`Agenda de ${MESES[mes - 1]}/${ano} importada com sucesso. ✅`);
        setTimeout(() => setShareMsg(''), 5000);
      }
      await carregarAgenda();
    } catch (e) {
      setErro(e.message || 'Erro ao solicitar agenda.');
    } finally {
      setSolicitando(false);
    }
  }, [ano, mes, carregarAgenda]);

  // Monta um texto da agenda (com a próxima data), copia e abre o WhatsApp pronto pra compartilhar.
  const compartilharAgenda = useCallback(() => {
    const itens = (obrigacoes || [])
      .map((o) => ({
        dia: (String(getDiaDisplay(o)).match(/\d{1,2}/) || [''])[0],
        desc: String(o.descricao || '').split('–')[0].split('(')[0].trim(),
      }))
      .filter((x) => x.dia && x.desc)
      .sort((a, b) => (parseInt(a.dia, 10) || 99) - (parseInt(b.dia, 10) || 99));
    const linhas = itens.map((x) => `• Dia ${String(x.dia).padStart(2, '0')} — ${x.desc}`).join('\n');
    const proxNomes = itens.filter((x) => parseInt(x.dia, 10) === proximoDia).map((x) => x.desc).join(', ');
    const now = new Date();
    const ehHoje = proximoDia != null && proximoDia === now.getDate() && mes === now.getMonth() + 1 && ano === now.getFullYear();
    const destaque = proximoDia != null
      ? (ehHoje
          ? `🔔 *Hoje vence: ${proxNomes || 'obrigação do dia'}*\n\n`
          : `⏰ *Próximo vencimento: dia ${proximoDia}${proxNomes ? ' — ' + proxNomes : ''}*\n\n`)
      : '';
    const texto =
      `📅 *Agenda de obrigações — ${MESES[mes - 1]}/${ano}*\n\n` +
      destaque +
      `Pessoal, segue a agenda dos prazos deste mês 👇\n\n` +
      `🗓️ Obrigações do mês:\n${linhas}\n\n` +
      `Fiquem atentos aos prazos! 📌\nQualquer dúvida, estamos à disposição. 🤝`;
    try {
      navigator.clipboard.writeText(texto);
      setShareMsg('Mensagem copiada — é só colar no WhatsApp! ✅');
    } catch (_) {
      setShareMsg('Não consegui copiar — selecione e copie manualmente.');
    }
    setTimeout(() => setShareMsg(''), 5000);
  }, [obrigacoes, proximoDia, mes, ano]);

  return (
    <div className="fis-page fis-page--wide agenda-page agenda-page--wide agenda-page--dashboard">
      <section className="dashboard-agenda-surface" aria-labelledby="agenda-titulo">
        <header className="dashboard-header fis-header">
          <div>
            <h1 id="agenda-titulo" className="fis-title">Agenda de obrigações</h1>
            <p className="fis-subtitle">Declarações e obrigações de {MESES[mes - 1].toLowerCase()} de {ano}</p>
          </div>
          {ehMesCorrente && proximoDia != null && (
            <p className="dashboard-header__status">
              Hoje, dia {diaHoje} <span>·</span> próximo prazo dia <strong>{proximoDia}</strong>
            </p>
          )}
        </header>

        <div className="agenda-mes-row">
          <div className="dashboard-periodo" aria-label="Período da agenda">
            <select
              className="agenda-filtros__select agenda-filtros__select--mes"
              value={mes}
              onChange={(e) => setMes(Number(e.target.value))}
              aria-label="Mês"
            >
              {MESES.map((l, i) => (
                <option key={l} value={i + 1}>{l}</option>
              ))}
            </select>
            <select
              className="agenda-filtros__select agenda-filtros__select--ano"
              value={ano}
              onChange={(e) => setAno(Number(e.target.value))}
              aria-label="Ano"
            >
              {[ano - 1, ano, ano + 1].filter((y) => y >= 2024).map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          <button type="button" className="dashboard-toolbar__icon" onClick={carregarAgenda} title="Atualizar agenda" aria-label="Atualizar agenda">↻</button>
          {!loading && !erro && (
            <span className="agenda-filtros__contador agenda-filtros__contador--inline">
              {obrigacoes.length} declarações
            </span>
          )}
          <div className="dashboard-toolbar__spacer" />
          <details className="dashboard-acoes">
            <summary aria-label="Mais ações da agenda">•••</summary>
            <div className="dashboard-acoes__menu">
              {token ? (
                <button type="button" onClick={handleSolicitar} disabled={solicitando || loading}>
                  {solicitando ? 'Solicitando…' : (obrigacoes.length ? 'Solicitar novamente à Receita' : 'Solicitar agenda à Receita')}
                </button>
              ) : (
                <p>Entre na plataforma para solicitar a importação.</p>
              )}
              <button type="button" onClick={compartilharAgenda} disabled={loading || !obrigacoes.length}>
                Copiar agenda para compartilhar
              </button>
            </div>
          </details>
        </div>
        {shareMsg && <div className="agenda-img-feedback">{shareMsg}</div>}
        {aviso && <div className="agenda-aviso">{aviso}</div>}

        {erro && <div className="agenda-erro">{erro}</div>}
        {loading && <div className="agenda-loading">Carregando agenda…</div>}

        {!loading && !erro && (
          <>
          <AgendaObrigacoesTable
            rows={obrigacoesVisiveis}
            modo="declaracoes"
            wrapClassName="agenda-tabela-wrap--show-all"
            highlightDay={proximoDia}
          />
          {obrigacoes.length > 7 && (
            <button
              type="button"
              className="dashboard-agenda-toggle"
              onClick={() => setAgendaExpandida((valor) => !valor)}
              aria-expanded={agendaExpandida}
            >
              {agendaExpandida ? 'Mostrar menos' : `Mostrar mais ${obrigacoesOcultas} declarações`}
              <span aria-hidden="true">{agendaExpandida ? '↑' : '↓'}</span>
            </button>
          )}
          </>
        )}
      </section>
    </div>
  );
}
