# Backend Nexvg Manager

Este diretório contém a estrutura inicial do backend do projeto com:

- Node.js + Express
- Prisma ORM
- PostgreSQL
- Autenticação JWT
- Criptografia com bcrypt
- Arquitetura organizada em rotas, controllers, services, middlewares e config

## Como iniciar

1. Instale as dependências:
   npm install

2. Configure o banco PostgreSQL e o arquivo .env.

3. Gere o cliente Prisma:
   npx prisma generate

4. Rode as migrações:
   npx prisma migrate dev --name init

5. Inicie o servidor:
   npm run dev

## Mensalidades recorrentes

A migração `20261130190000_add_recurring_contracts` adiciona contratos e estados de previsão sem apagar pagamentos existentes. Contratos inferidos do histórico são criados como `needs_review`; revise os valores promocional e fixo na tela Financeiro antes de confirmar cada contrato.

A migração `20261211180000_add_client_billing_type` classifica os clientes existentes como mensalistas. Clientes híbridos não geram mensalidades. Para mensalistas ativos, as previsões cobrem o mês atual e os seis meses seguintes; somente a primeira mensalidade e as precedidas por uma mensalidade paga podem ser marcadas como pagas. O pagamento da estrutura não valida mensalidades. A falta de pagamento não inativa o cliente automaticamente.

Ao inativar um cliente ou mudar seu tipo para híbrido, as projeções não validadas são excluídas, mas mensalidades pagas, iniciais e validadas são preservadas. Uma mensalidade preservada pode ser paga sem reativar o cliente. A receita mensal prevista soma todas as mensalidades existentes; a RMPV soma as mensalidades disponíveis para pagamento ou já pagas, usando o valor fixo.

A migração `20261211190000_add_manual_payment_validation` permite validar manualmente uma mensalidade não validada na tela Financeiro. A validação manual permanece mesmo sem o pagamento anterior e pode ser desfeita enquanto a mensalidade estiver em aberto; ao desfazê-la, a validação automática volta a prevalecer. Mensalidades validadas manualmente também integram a RMPV e são preservadas na inativação.

Em Financeiro > Iniciar cobrança > Mensalidade, a opção de continuidade usa o mês do primeiro vencimento, inclusive no passado, para um cliente mensalista ativo. O valor informado é igual antes e após o vencimento. O mês inicial é validado manualmente; os seguintes são liberados pelo pagamento do mês anterior. A geração vai até seis meses após o mês atual e é recusada se já houver mensalidades no período, preservando o histórico.

A migração `20261222160000_add_recurring_contract_month` separa o mês do contrato da primeira competência de cobrança. Para novos contratos, é necessário escolher a data do primeiro vencimento: as mensalidades começam nesse mês, sem gerar cobranças nos meses anteriores; a previsão continua limitada a seis meses após o mês atual. Contratos existentes mantêm suas mensalidades e usam o início anteriormente registrado quando não houver mês do contrato separado.

A migração `20261222123000_add_payment_deletion_marker` impede que uma mensalidade excluída seja recriada automaticamente. A exclusão requer confirmação e não permite apagar pagamentos recebidos. Para recriar um mês excluído, selecione-o em Financeiro > Iniciar cobrança > Mensalidade (use continuidade para meses passados); somente esse mês será recriado, sem alterar mensalidades posteriores.

Para mensalidades legadas sem mês informado ou com o mês vazio, a competência usada na reconciliação e na restauração é a do vencimento.

Ao registrar um pagamento, a reconciliação processa apenas o cliente afetado; a reconciliação completa continua na listagem e na rotina periódica. O dashboard e o financeiro podem exibir dados salvos no navegador enquanto atualizam. No financeiro, alterações ficam desativadas até os clientes serem atualizados; se a atualização falhar, é possível tentar novamente.

Antes de aplicar a migração em produção, faça backup do banco e revise a lista de contratos legados que será inferida. O deploy do backend executa `prisma migrate deploy` no `prestart`.

Para validar as regras recorrentes localmente:

```sh
npm test
```

## Endpoints iniciais

- GET /health
- POST /api/auth/login
- POST /api/auth/admin
- GET /api/auth/validate
- GET /api/leads
- POST /api/leads
- POST /api/leads/public
- PUT /api/leads/:id
- DELETE /api/leads/:id
- POST /api/leads/:id/convert
