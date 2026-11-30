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

A migração `20261130190000_add_recurring_contracts` adiciona contratos e estados de previsão sem apagar pagamentos existentes. Contratos inferidos do histórico são criados como `needs_review`; revise os valores promocional e fixo na tela Financeiro antes de confirmar cada contrato. A geração de previsões vai até dezembro de 2027. A competência atual pode ser paga mesmo sem validação anterior; esse pagamento valida somente a competência seguinte, enquanto projeções futuras continuam bloqueadas até serem validadas.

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
