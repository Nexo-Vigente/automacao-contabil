'use client';

import './termos.css';
import { linkWhatsapp, plataforma } from '@/lib/plataforma';

const whatsapp = linkWhatsapp('Olá! Preciso de suporte em automação contábil.');

export default function TermosPage() {
  return (
    <div className="legal-page termos-page">
      <header className="legal-header">
        <h1 className="legal-title">Termos de Uso</h1>
        <p className="legal-subtitle">{plataforma.razao} — Última atualização: setembro de 2026</p>
      </header>

      <div className="legal-content">
        <section><h2>1. Identificação e aceitação</h2><p>
          Estes Termos regulam o acesso aos serviços de automação contábil disponibilizados por
          <strong> {plataforma.razao}</strong>
          {plataforma.cnpj ? <>, CNPJ <strong> {plataforma.cnpj}</strong></> : null}
          {' '}(&quot;{plataforma.nome}&quot;). Ao utilizar os
          recursos públicos ou uma área contratada, o usuário declara ter lido e aceitado estes Termos.
        </p></section>

        <section><h2>2. Serviços públicos e gratuitos</h2><p>
          Leitor de Lei, Pesquisa CNAE, Calculadora de Tributos e Notícias podem ser acessados
          gratuitamente. Esses recursos são informativos, podem ter fontes e atualizações próprias e
          não incluem execução de rotinas, transmissão de obrigações ou atendimento contábil individual.
        </p></section>

        <section><h2>3. Serviços contratados</h2><p>
          Os demais recursos são destinados a escritórios contábeis contratantes e dependem de login,
          provisionamento e módulos previstos na proposta ou no contrato comercial. Conforme o escopo
          contratado, podem incluir gestão de carteira e empresas, faturamento, auditorias, Consultor IA,
          Reforma Tributária, financeiro e CPS, apurações de Simples Nacional, MEI e Lucro Presumido/Real,
          contabilidade, eSocial, emissão fiscal, situação fiscal, Caixa Postal RFB e notificações.
        </p><p>
          A disponibilidade, os limites, os custos de integrações, a implantação e o suporte obedecem ao
          contrato de cada escritório. A existência de um recurso na interface não garante sua contratação
          nem sua ativação para todos os clientes.
        </p></section>

        <section><h2>4. Contas, usuários e credenciais</h2><p>
          O acesso às áreas contratadas é restrito às pessoas autorizadas pelo escritório. O usuário deve
          fornecer dados corretos, proteger sua conta e comunicar acessos suspeitos. Certificados digitais,
          procurações, credenciais e autorizações de terceiros somente podem ser cadastrados por pessoa
          legitimada e permanecem sujeitos às regras dos respectivos emissores e órgãos.
        </p></section>

        <section><h2>5. Papel do contador e limites da automação</h2><p>
          Os serviços apoiam a organização, análise e execução da rotina contábil, fiscal e tributária,
          mas não substituem o julgamento nem a responsabilidade técnica do contador. Cálculos,
          classificações, textos gerados por IA, alertas, simulações e documentos devem ser revisados pelo
          profissional responsável antes de qualquer decisão, entrega ou transmissão.
        </p><p>
          Informações de fontes públicas ou de terceiros podem sofrer atraso, indisponibilidade ou mudança.
          Resultados sobre Reforma Tributária e cenários futuros são estimativas baseadas nas normas e
          premissas indicadas, não promessa de economia nem decisão fiscal definitiva.
        </p></section>

        <section><h2>6. Integrações e atos externos</h2><p>
          Alguns módulos se conectam a serviços como Receita Federal, Serpro, portais fiscais, emissores de
          notas e provedores de inteligência artificial. Consultas pagas, transmissões, emissões e demais
          atos externos dependem de autorização, configuração e disponibilidade desses serviços. O usuário
          deve conferir protocolo, recibo, situação e conteúdo antes de considerar um ato concluído.
        </p></section>

        <section><h2>7. Uso permitido</h2><p>
          É proibido usar os serviços para finalidade ilícita; acessar dados de outro escritório; compartilhar
          acesso com pessoa não autorizada; contornar limites; executar consultas em massa sem permissão;
          introduzir código malicioso; copiar, revender ou explorar a tecnologia fora do contrato; ou usar
          dados e documentos sem base legal e autorização adequadas.
        </p></section>

        <section><h2>8. Dados, confidencialidade e propriedade intelectual</h2><p>
          Cada escritório conserva responsabilidade pelos dados de sua carteira e deve orientar sua equipe
          quanto ao sigilo profissional e à proteção de dados. O tratamento realizado pela {plataforma.nome} segue a Política de Privacidade e o contrato aplicável. Software, interface, métodos,
          modelos, relatórios e materiais próprios ou licenciados são protegidos por direitos de propriedade
          intelectual; normas e atos oficiais permanecem sujeitos ao regime jurídico de suas fontes.
        </p></section>

        <section><h2>9. Disponibilidade e responsabilidade</h2><p>
          Empregamos esforços razoáveis de segurança, continuidade e correção, sem garantir operação
          ininterrupta de redes ou sistemas de terceiros. Nenhuma disposição destes Termos exclui direitos ou
          responsabilidades que não possam ser afastados pela legislação. Eventual responsabilidade será
          apurada conforme o contrato, a participação de cada parte e a lei aplicável.
        </p></section>

        <section><h2>10. Contratação, suspensão e encerramento</h2><p>
          Preço, vigência, reajuste, implantação, módulos, limites, cancelamento e tratamento dos dados ao fim
          da relação constam da proposta ou do contrato do escritório. O acesso pode ser suspenso por risco de
          segurança, uso indevido, inadimplência ou encerramento contratual, observadas as regras aplicáveis.
        </p></section>

        <section><h2>11. Alterações e legislação aplicável</h2><p>
          Estes Termos podem ser atualizados para refletir mudanças legais, técnicas ou comerciais. Alterações
          relevantes serão informadas por canal adequado. Aplicam-se as leis brasileiras e o foro será definido
          conforme o contrato e as regras legais de competência, preservados os direitos inderrogáveis do usuário.
        </p></section>

        <section><h2>12. Contato</h2><p>
          Para dúvidas sobre estes Termos, fale com o suporte de automação contábil pelo{' '}
          <a href={whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp</a> ou acesse a página <a href="/suporte">Suporte</a>.
        </p></section>
      </div>
    </div>
  );
}
