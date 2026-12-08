# Gemini Code Roadmap

Plano evolutivo do **Gemini Code** respeitando as restricoes de arquitetura em [AGENTS.md](../AGENTS.md):
- Execucao 100% oculta via binario oficial `agy` (sem janelas de console, sem extracao de OAuth e sem chamadas diretas a APIs internas).
- Uso estritamente interativo (human-in-the-loop): sem loops autonomos em background e sem bypass de permissoes.

---

## Entregue (v0.1 - v0.3)
- [x] Core Rust (Tauri v2) com cliente `agy acp --stdio` (JSON-RPC 2.0 NDJSON) e pool de workers persistentes por workspace
- [x] Persistencia local em SQLite (`workspaces`, `session_metadata`, `ui_preferences`, `deleted_sessions`) com cache de health e modelos
- [x] Interface Warm Charcoal TUI com streaming suavizado, cards de tool calls, diff viewer, Inline Ledger de permissoes (`Y`/`N`), Command Palette (`Ctrl+K`) e painel `stderr` (`Ctrl+J`)
- [x] Gerenciamento de sessoes: criar (`+ new`), trocar instantaneamente, renomear, fixar (`pin`) e deletar
- [x] Phase 2 Core + UI: paineis de MCP Servers, Plugins, Agents e editor atomico de `settings.json`
- [x] In-App Updates assinados via minisign + GitHub Releases e script `release.ps1` com modo `-LocalRelease`

---

## Milestone 1: Usage de Modelos, Contexto e Continuidade (v0.4)
- [x] **Painel de Usage dos Modelos (semanal e janela de 5h)**: acompanhamento visual de consumo por familia de modelos (**Gemini**, **Claude** e **GPT**), combinando tokens/turnos registrados no SQLite local com dados reportados pelo `agy` (`/credits` e uso por sessao)
- [X] **Indicador visual de janela de contexto (`/context`)**: barra de preenchimento do contexto da sessao ativa com alerta para compactacao (`/compact`) antes de atingir o limite
- [X] **Restauracao real de historico ao retomar sessoes**: carregar mensagens e tool calls anteriores ao reabrir o app ou trocar para uma sessao antiga salva no `agy`
- [X] **Notificacoes nativas do Windows**: toast do sistema quando a IA terminar um turno longo ou ficar aguardando aprovacao (`Allow/Deny`) com a janela em segundo plano
- [X] **Auto-titulo inteligente de sessoes**: gerar titulo legivel para novas sessoes a partir do primeiro prompt do usuario (ou titulo retornado pelo ACP) em vez de UUID abreviado

---

## Milestone 2: Multi-Painel e Visualizacao de Arquivos no App (v0.5)
- [X] **Layout Multi-Painel (duplo, triplo e quadruplo)**:
  - [X] Suporte a layouts `1x1`, `2x1` (duplo), `3 colunas` (triplo) e `2x2` (quadruplo) com divisores redimensionaveis
  - [X] Permitir abrir multiplos chats simultaneos (mesmo workspace ou workspaces diferentes) lado a lado
  - [X] Permitir misturar paineis de chat com paineis de arquivo, diff ou preview no mesmo grid
  - [X] Atalhos de teclado para focar, dividir e fechar paineis (`Ctrl+\`, `Ctrl+1..4`)
- [X] **Abertura e visualizacao de arquivos dentro do app**:
  - [X] Arvore de arquivos do workspace (file explorer recolhivel) + Quick Open (`Ctrl+P`) com busca fuzzy
  - [X] Visualizador interno de codigo com syntax highlighting, numeracao de linhas, busca no arquivo (`Ctrl+F`) e copia rapida
  - [X] Visualizador interno de Markdown renderizado, JSON formatado e imagens (`.png`, `.jpg`, `.svg`, `.webp`)
  - [X] Clicar em caminhos de arquivo nas respostas da IA ou nos cards de `tool_call` abre o arquivo diretamente em um painel ao lado (com salto para linha `#L123`)
- [x] **Painel Files Changed (estilo Antigravity 2.0)**:
  - [x] Lista consolidada de arquivos criados/editados na sessao atual com contagem `+add / -del`
  - [x] Alternancia entre diff unificado e diff side-by-side

---

## Milestone 3: Recursos do Antigravity 2.0 sobre o `agy` CLI (v0.6)
- [x] **`@` Mentions com autocomplete no composer**:
  - [x] `@arquivo` e `@pasta` (busca fuzzy no workspace ativo)
  - [x] `@sessao` (referenciar conversa anterior)
  - [x] `@mcp` e `@rule` (injetar contexto de servidores MCP ou regras locais)
- [x] **Menu de `/` Slash Commands com typeahead**:
  - [x] Listar comandos suportados pelo `agy` com descricao e atalho (`/compact`, `/diff`, `/context`, `/effort`, `/fork`, `/clear`, `/btw`, `/codesearch`, `/learn`, `/grill-me`)
  - [x] Execucao integrada de `/fork` (ramificar conversa atual em nova sessao) e `/btw` (pergunta lateral rapida sem interromper o turno principal)
- [x] **Upload e colagem de midia (`Ctrl+V` e drag-and-drop)**:
  - [x] Colar screenshots da area de transferencia ou arrastar imagens/arquivos para o composer enviando blocos `image` / `resource` via `agy acp`
- [ ] **Auxiliary Pane (estilo Antigravity 2.0)**:
  - [ ] Aba **Subagents**: monitorar subagentes disparados durante um turno e aprovar acoes pendentes
  - [ ] Aba **Artifacts**: visualizar planos, relatorios e documentos Markdown gerados pela IA com botao de revisao/aprovacao
  - [ ] Aba **Output / Comandos**: historico pesquisavel de comandos executados e seus exit codes
- [x] **Elicitation / Perguntas interativas nativas**:
  - [x] Renderizar perguntas de multipla escolha emitidas pelo `agy acp` como cartoes interativos clicaveis no chat
- [x] **Gerenciador visual de Skills, Rules e Hooks**:
  - [x] Inspecionar skills, rules e hooks ativos no workspace e no perfil global (`~/.gemini/`) sem precisar abrir o explorador de arquivos
- [x] **Editor visual de Permissoes e Sandbox (Global e por Workspace)**:
  - [x] Configurar `toolPermission` (`request-review`, `proceed-in-sandbox`, `strict`, `always-proceed`), `enableTerminalSandbox`, `allowNonWorkspaceAccess` e listas de allow/ask/deny por projeto diretamente na UI

---

## Milestone 4: Produtividade, Busca e Git (v0.7)
- [ ] **Busca global em sessoes e Code Search (`/codesearch`)**: buscar texto em todo o historico de conversas e pesquisar codigo no workspace com preview instantaneo
- [ ] **Status Git somente-leitura**: exibir branch atual e contador de arquivos modificados na statusline, com visualizador rapido de `git diff` do workspace
- [ ] **Composer avancado**:
  - [ ] Historico de prompts enviados navegavel com seta cima/baixo
  - [ ] Templates/snippets de prompt reutilizaveis por workspace
  - [ ] Modo de fila de mensagens (`queue` vs `send-immediately` / steering visual claro)
  - [ ] Modo Vim opcional no composer (sincronizado com `editorMode` do CLI)
- [ ] **Gerenciador completo de MCP**: alem de `enable`/`disable`, suportar adicionar (`agy mcp add`), remover (`agy mcp remove`) e testar status de conexao
- [ ] **Exportacao de sessoes**: exportar conversa completa para Markdown ou JSON com 1 clique

---

## Milestone 5: Polimento Windows, Seguranca e Performance (v0.8+)
- [x] **Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`)**: garantir limpeza automatica de 100% da arvore `agy` + servidores MCP caso o app seja encerrado abruptamente pelo Gerenciador de Tarefas
- [ ] **System Tray opcional**: minimizar para a bandeja do Windows com badge visual quando houver permissao pendente ou turno concluido
- [ ] **Personalizacao de aparencia**: selecao de temas TUI (Warm Charcoal, High Contrast, Light Parchment), ajuste de tamanho de fonte e largura maxima da conversa
- [ ] **Atualizacao assistida do `agy` CLI**: detectar nova versao do binario `agy` e oferecer botao explicito para executar `agy update` + exibir changelog (`agy changelog`)
- [ ] **Pacote de diagnostico**: botao nas configuracoes para copiar/exportar relatorio tecnico anonimizado (versao do app, versao do `agy`, ultimas linhas de `stderr` e status ACP)
