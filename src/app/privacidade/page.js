'use client';

import '../termos/termos.css';
import { linkWhatsapp, plataforma } from '@/lib/plataforma';

const whatsapp = linkWhatsapp('Olá! Preciso de suporte em automação contábil.');

export default function PrivacidadePage() {
  return (
    <div className="legal-page privacidade-page">
      <header className="legal-header">
        <h1 className="legal-title">Política de Privacidade</h1>
        <p className="legal-subtitle">{plataforma.razao} — Última atualização: setembro de 2026</p>
      </header>

      <div className="legal-content">
        <section><h2>1. Quem somos e a quem esta Política se aplica</h2><p>
          Esta Política explica como <strong>{plataforma.razao}</strong>
          {plataforma.cnpj ? <>, CNPJ <strong>{plataforma.cnpj}</strong>,</> : null} trata dados pessoais nos serviços de automação
          contábil, em conformidade com a Lei Geral de Proteção de Dados — LGPD.
        </p><p>
          Para dados de conta, segurança, suporte e contratação, a {plataforma.nome} atua como
          controladora. Nos dados de clientes, sócios, empregados e documentos da carteira inseridos pelo
          escritório, em regra o escritório contratante define as finalidades e atua como controlador, e a{' '}
          {plataforma.nome} realiza o tratamento como operadora, segundo suas instruções e o contrato.
        </p></section>

        <section><h2>2. Dados tratados</h2><ul>
          <li><strong>Conta e acesso:</strong> nome, e-mail, foto e identificadores fornecidos pelo Google ou Apple, escritório vinculado, perfil e registros de autenticação.</li>
          <li><strong>Uso e segurança:</strong> endereço IP, dispositivo, navegador, data e hora, ações relevantes, falhas, consumo e registros técnicos.</li>
          <li><strong>Suporte e contratação:</strong> dados de contato, mensagens, solicitações, proposta, módulos contratados e registros administrativos ou financeiros da relação comercial.</li>
          <li><strong>Operação contábil:</strong> dados cadastrais de empresas, sócios, responsáveis, empregados e terceiros; documentos fiscais, contábeis, trabalhistas e financeiros; anotações, obrigações, recibos, procurações e certificados digitais inseridos ou autorizados pelo escritório.</li>
          <li><strong>Automação e IA:</strong> perguntas, instruções, arquivos, contexto autorizado da carteira e respostas geradas durante o uso dos recursos contratados.</li>
        </ul><p>
          Nas ferramentas públicas — Leitor de Lei, Pesquisa CNAE, Calculadora e Notícias — não é
          necessário criar conta. Ainda podemos tratar registros técnicos mínimos para segurança,
          prevenção de abuso e funcionamento do serviço.
        </p></section>

        <section><h2>3. Para que usamos os dados</h2><ul>
          <li>autenticar usuários e manter o ambiente correto de cada escritório;</li>
          <li>executar módulos contratados, organizar a carteira e gerar análises, cálculos e documentos;</li>
          <li>realizar integrações e atos externos autorizados pelo escritório;</li>
          <li>atender suporte, implantar, parametrizar e administrar a relação contratual;</li>
          <li>proteger contas, investigar falhas, prevenir fraude e manter trilhas de auditoria;</li>
          <li>cumprir obrigações legais, regulatórias e determinações de autoridades;</li>
          <li>melhorar o serviço com métricas agregadas ou dados anonimizados, quando possível.</li>
        </ul></section>

        <section><h2>4. Bases legais</h2><p>
          Conforme a finalidade, o tratamento pode se apoiar na execução de contrato ou de procedimentos
          preliminares, cumprimento de obrigação legal ou regulatória, exercício regular de direitos,
          legítimo interesse com avaliação de necessidade e impacto, proteção contra fraude e, quando
          efetivamente necessário, consentimento. Dados sensíveis somente são tratados nas hipóteses
          permitidas pela LGPD e dentro do escopo autorizado.
        </p></section>

        <section><h2>5. Compartilhamento e operadores</h2><p>
          Dados podem ser tratados por fornecedores necessários de hospedagem, banco de dados,
          autenticação, monitoramento, comunicação, inteligência artificial e integrações fiscais ou
          contábeis, sempre conforme a finalidade e as salvaguardas aplicáveis. Também pode haver
          compartilhamento com órgãos públicos, autoridades ou parceiros autorizados pelo escritório.
          Não vendemos dados pessoais nem os utilizamos para publicidade de terceiros.
        </p><p>
          Alguns fornecedores podem tratar dados fora do Brasil. Nesses casos, adotamos mecanismos e
          salvaguardas compatíveis com a LGPD e limitamos o envio ao necessário para prestar o serviço.
        </p></section>

        <section><h2>6. Segurança e separação dos escritórios</h2><p>
          Aplicamos controles de acesso, comunicação por HTTPS, isolamento lógico de ambientes, proteção
          de segredos e dados sensíveis, registros de segurança, limitação de requisições e rotinas de
          prevenção e resposta a incidentes. Nenhum sistema é imune a riscos; usuários também devem
          proteger suas contas, dispositivos, certificados e permissões.
        </p></section>

        <section><h2>7. Retenção e descarte</h2><p>
          Os dados são mantidos pelo período necessário à prestação do serviço, à segurança, ao exercício
          de direitos e ao cumprimento de obrigações legais ou contratuais. Os prazos variam conforme a
          categoria e o papel de cada parte. Ao término, os dados são eliminados, anonimizados ou devolvidos
          conforme o contrato, as instruções do escritório e as hipóteses legais de conservação.
        </p></section>

        <section><h2>8. Direitos dos titulares</h2><p>
          Nos termos da LGPD, o titular pode solicitar confirmação e acesso, correção, informação sobre
          compartilhamento, anonimização, bloqueio ou eliminação quando cabíveis, portabilidade conforme
          regulamentação, oposição, revogação do consentimento e revisão de decisões exclusivamente
          automatizadas. Podemos pedir informações para confirmar a identidade e proteger os dados.
        </p><p>
          Se o pedido envolver dados da carteira de um escritório, ele poderá ser encaminhado ao respectivo
          controlador. Para exercer seus direitos, use o <a href={whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp</a> ou a página <a href="/suporte">Suporte</a>.
        </p></section>

        <section><h2>9. Cookies e armazenamento local</h2><p>
          Utilizamos tecnologias necessárias para sessão, autenticação, preferências, segurança e operação
          da interface. Provedores de login podem utilizar cookies sob suas próprias políticas. Não usamos
          cookies para publicidade comportamental de terceiros.
        </p></section>

        <section><h2>10. Alterações e contato</h2><p>
          Esta Política pode ser atualizada para refletir mudanças legais, técnicas ou operacionais. A versão
          vigente e sua data ficam disponíveis nesta página. Dúvidas, solicitações e comunicações de
          privacidade podem ser enviadas ao suporte de automação contábil pelo{' '}
          <a href={whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp</a>.
        </p></section>
      </div>
    </div>
  );
}
