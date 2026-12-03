# DESIGN.md - Gemini Code (Warm Charcoal TUI)

Sistema de design oficial da camada Frontend/UI do **Gemini Code** (Tauri v2, React 19, TypeScript, Tailwind CSS v4), alinhado ao contrato do Core em `docs/core-contract.md`.

---

## 1. Direcao Visual e Principios

**Direcao escolhida:** **Warm Charcoal TUI** (referencias reais: OpenCode TUI/Desktop e Claude Code CLI).

A interface une a clareza operacional de um terminal moderno (alinhamento em grade, tipografia monospace de alta nitidez, separacao por linhas de `1px`, atalhos de teclado sempre visiveis) com a ergonomia de um aplicativo desktop nativo (cliques diretos, diffs expansiveis, alternancia rapida de workspaces/sessoes, drawer de diagnostico e aprovacoes humanas claras).

### Regras inviolaveis
1. **Cor vai nos dados e nos estados, nunca em decoracao.** Acento ambar (`#E59A63`) aparece apenas em foco, indicador ativo, cursor de prompt e aprovacoes pendentes.
2. **Superficies planas.** Separacao exclusivamente por passo tonal de cinza-carvao e bordas solidas de `1px`. Zero sombras em elementos estaticos, zero gradientes, zero glassmorphism.
3. **100% human-in-the-loop visivel.** Todo `PermissionRequest` (`allow_once` / `deny`) e exibido inline no fluxo com destaque lateral ambar de `3px`, diff ou parametros completos e acoes explicitas.
4. **Zero ruido generico de IA.** Sem emojis, sem cards com icones em circulos coloridos, sem badges flutuantes decorativos, sem animacoes de entrada em telas de trabalho.
5. **Monospace-first real.** Toda a UI compartilha uma unica familia monospace calibrada para leitura prolongada em fundo escuro.

---

## 2. Tokens de Cor

Todos os componentes devem consumir exclusivamente tokens semanticos definidos em `src/styles/index.css` (`:root` + `@theme` do Tailwind CSS v4). Nunca usar cores hardcoded fora desta tabela.

### 2.1 Superficies
| Token CSS | Hex | Uso |
| --- | --- | --- |
| `--bg-canvas` | `#1B1918` | Fundo principal do transcript e viewport |
| `--bg-sidebar` | `#161413` | Sidebar esquerda de workspaces e sessoes |
| `--bg-statusline` | `#141211` | Barra inferior TUI e drawer de `stderr` |
| `--bg-composer-bar` | `#201D1C` | Faixa do composer e rodape de cards de permissao |
| `--bg-elevated` | `#242120` | Blocos de diff, cards de diagnostico, cabecalhos internos |
| `--bg-input` | `#2B2725` | Campo do composer, inputs, item ativo na sidebar |
| `--bg-hover` | `#2E2A28` | Hover em linhas de sessao, tools e itens de menu |
| `--bg-active` | `#342F2C` | Estado pressionado / selecionado secundario |

### 2.2 Bordas
| Token CSS | Hex | Uso |
| --- | --- | --- |
| `--border-subtle` | `#2A2624` | Divisores internos entre turnos e linhas de tool |
| `--border-default` | `#383330` | Divisores estruturais (sidebar, composer, statusline, cards) |
| `--border-strong` | `#4A433F` | Bordas de inputs em repouso, botoes secundarios, overlays |
| `--border-focus` | `#E59A63` | Anel de foco de teclado e borda de input ativo |

### 2.3 Tipografia (Ink)
| Token CSS | Hex | Contraste em `#1B1918` | Uso |
| --- | --- | --- | --- |
| `--fg-primary` | `#F5F2EE` | ~15.1:1 (AAA) | Texto principal, respostas do `agy`, prompt do usuario, titulos |
| `--fg-secondary` | `#D8D2CB` | ~11.6:1 (AAA) | Nomes de tools, saidas de comando, texto de diff neutro |
| `--fg-muted` | `#A69F98` | ~6.7:1 (AA) | Metadados, timestamps, caminhos secundarios, labels de controles |
| `--fg-subtle` | `#7C756E` | ~4.1:1 | Prefixes inativos, separadores, contagem secundaria em repouso |
| `--fg-inverse` | `#1B1918` | ~8.1:1 em `#E59A63` | Texto sobre botao primario ambar |

### 2.4 Acento e Estados Semanticos
| Token CSS | Hex | Fundo suave (tint) | Uso |
| --- | --- | --- | --- |
| `--accent-amber` | `#E59A63` | `#2C221A` | Acao primaria, foco, prompt `>`, permissao pendente, aba ativa |
| `--accent-amber-hover` | `#EEAC7B` | `#35281E` | Hover do botao primario |
| `--status-success` | `#6FCF97` | `#1D2E24` | `auth: ok`, tool `done`, decisao `allow_once`, adicoes de diff |
| `--status-danger` | `#EB6F6F` | `#331E1E` | `error`, tool `denied`, `AGY_PROCESS_CRASHED`, remocoes de diff |
| `--status-warning` | `#E59A63` | `#2C221A` | `awaiting_permission`, `WARN` no `stderr`, `AGY_PROTOCOL_ERROR` |
| `--status-info` | `#8AB4F8` | `#1B2433` | `awaiting_question`, notificacao de atualizacao disponivel |

### 2.5 Diff Unificado (`FileDiff`)
| Token CSS | Hex | Uso |
| --- | --- | --- |
| `--diff-add-bg` | `#1D2E24` | Fundo de linha adicionada (`+`) |
| `--diff-add-fg` | `#9DE2B8` | Texto de linha adicionada |
| `--diff-add-sign` | `#6FCF97` | Sinal `+` e contador `+N` |
| `--diff-del-bg` | `#331E1E` | Fundo de linha removida (`-`) |
| `--diff-del-fg` | `#F29D9D` | Texto de linha removida |
| `--diff-del-sign` | `#EB6F6F` | Sinal `-` e contador `-M` |
| `--diff-ctx-fg` | `#C8C2BA` | Linha de contexto inalterada |
| `--diff-hunk-bg` | `#201D1C` | Cabecalho de hunk (`@@ ... @@`) |
| `--diff-ln-fg` | `#6E6761` | Coluna de numeros de linha |

---

## 3. Tipografia

### 3.1 Familia e Empacotamento
* **Familia unica:** `"JetBrains Mono", "Cascadia Mono", "Cascadia Code", "Consolas", ui-monospace, monospace`
* **Empacotamento offline:** instalar `@fontsource/jetbrains-mono` (pesos `400`, `500`, `600`, `700`) para garantir renderizacao identica offline no desktop Windows sem depender de CDN.
* **Alinhamento numerico:** `font-variant-numeric: tabular-nums;` obrigatorio em toda a aplicacao (contadores de tokens, duracoes em ms, numeros de linha, timestamps).
* **Ligaduras:** `font-variant-ligatures: none;` obrigatorio em diffs, JSON de parametros de tool e linhas de `stderr` para manter precisao literal de caracteres (`!=`, `=>`, `===`, `->`).

### 3.2 Escala Fixa (Operate Mode)
Sem `clamp()` fluido. Tamanhos fixos garantem previsibilidade em monitores desktop.

| Token | Tamanho | Peso | Entrelinha | Tracking | Uso |
| --- | --- | --- | --- | --- | --- |
| `--type-title` | `15px` | `600` | `1.4` | `-0.01em` | Titulo da sessao ativa, titulo de dialog/gate |
| `--type-body` | `14px` | `400` / `500` | `1.58` | `0` | Mensagens do usuario, respostas markdown do `agy` |
| `--type-ui` | `13px` | `500` | `1.4` | `0` | Itens de sidebar, botoes, controles do composer |
| `--type-code` | `13px` | `400` | `1.55` | `0` | Blocos de codigo, tabela de diff, saida de tools, `stderr` |
| `--type-meta` | `12px` | `400` | `1.4` | `0` | Statusline TUI, metadados de sessao, timestamps, telemetria |
| `--type-micro` | `11px` | `600` | `1.3` | `0.04em` | Rotulos de papel (`YOU`, `AGY`, `TOOL`, `THINK`, `PERM`, `ERR`), keycaps, subtitulos de secao |

Regra de piso: nenhum texto interativo ou informativo pode ficar abaixo de `11px`.

---

## 4. Espacamento, Raios e Elevacao

### 4.1 Grade Espacial
Base estrita de `4px`:
* `--space-1`: `4px` (gaps internos entre icone/keycap e texto)
* `--space-2`: `8px` (padding compacto de botoes, gap entre linhas de tool)
* `--space-3`: `12px` (padding interno de sidebar, composer e cabecalhos de bloco)
* `--space-4`: `16px` (padding de cards de permissao e blocos de diagnostico)
* `--space-5`: `20px` (padding vertical do transcript)
* `--space-6`: `24px` (padding horizontal do transcript)

### 4.2 Raios de Borda
* `--radius-none`: `0px` (linhas de separacao, statusline, drawer de `stderr`)
* `--radius-xs`: `2px` (keycaps, indicadores inline na statusline)
* `--radius-sm`: `3px` (botoes, inputs, itens de sessao, blocos de diff e permissao)
* `--radius-md`: `4px` (somente overlays flutuantes: Command Palette e modais)

### 4.3 Elevacao
* Elementos no plano da janela (sidebar, transcript, blocos de diff, composer, statusline): `box-shadow: none`.
* Overlays flutuantes (`CommandPalette`, popovers de selecao de modelo/workspace, dialog de confirmacao): `border: 1px solid var(--border-strong)` + `box-shadow: 0 12px 32px rgba(0, 0, 0, 0.52)`.

---

## 5. Arquitetura de Layout (Shell Desktop)

A janela Tauri ocupa `100vw x 100vh` com `overflow: hidden` na raiz. Apenas a lista de sessoes, o transcript principal e o drawer de `stderr` possuem rolagem vertical independente.

```text
+-------------------+----------------------------------------------------+
| SIDEBAR (240px)   | TRANSCRIPT STAGE (flex: 1, scroll vertical)        |
| #161413           | #1B1918                                            |
|                   |  [Container centralizado max-width: 960px]         |
| - Brand + versao  |   - Header da sessao (titulo, workspace, status)   |
| - Workspace pick  |   - Turnos divididos por 1px (#2A2624)             |
| - + New session   |     [56px ROLE] | Conteudo (YOU/THINK/TOOL/AGY)    |
| - Pinned sessions |   - Bloco inline PermissionRequest + Diff          |
| - Recent sessions |                                                    |
|                   +----------------------------------------------------+
|                   | STDERR DRAWER (opcional, 180px, #141211)           |
|                   +----------------------------------------------------+
| - agy health row  | COMPOSER BAR (#201D1C, max-width interno: 960px)   |
+-------------------+----------------------------------------------------+
| TUI STATUSLINE (30px, #141211)                                         |
| [mode:default Shift+Tab] [model (effort)] | [in/out/think/cache] [err] |
+------------------------------------------------------------------------+
```

### 5.1 Dimensoes e Breakpoints Desktop
* **Sidebar esquerda:** `240px` fixa quando aberta; `0px` (recolhida) via `Ctrl+B` ou botao no cabecalho.
* **Largura util do transcript:** `max-width: 960px`, `margin: 0 auto`, `padding: 20px 24px`.
* **Coluna de papel (gutter esquerdo do turno):** `56px` fixa + `12px` de gap. Todos os prefixos (`YOU`, `THINK`, `TOOL`, `AGY`, `PERM`, `ERR`) compartilham exatamente a mesma borda esquerda e a mesma borda de conteudo (`68px` a partir do inicio da linha).
* **Statusline TUI:** altura fixa `30px`, `padding: 0 14px`, sempre visivel no rodape da janela.
* **Janela estreita (`< 900px`):** sidebar converte-se automaticamente em drawer sobreposto a esquerda com backdrop escuro (`rgba(0, 0, 0, 0.55)`) para preservar largura de leitura de diffs.

---

## 6. Mapeamento das Telas e Estados do Contrato

Cada tela e estado abaixo mapeia diretamente os comandos e eventos de `docs/core-contract.md`.

### 6.1 Gate de Saude e Autenticacao (`check_agy_health`)
Exibido em tela cheia centralizada (`max-width: 580px`, bloco `#242120` com borda `1px #383330`) quando `found === false`, `acpSupported === false` ou `authenticated === false`.
* **Checklist de diagnostico estilo CLI:**
  * `[OK]` ou `[ERR]` Binario `agy` encontrado (mostra `binaryPath` ou campo para informar/selecionar `overridePath` via `@tauri-apps/plugin-dialog` e persistir via `set_ui_preference`).
  * `[OK]` ou `[ERR]` Suporte ACP (`acpSupported`, exibe `version` ou instrucao `agy update` para `AGY_VERSION_UNSUPPORTED`).
  * `[OK]` ou `[ERR]` Autenticacao (`authenticated`, exibe comando copiavel `agy` / `agy acp --login` para `AGY_NOT_AUTHENTICATED`).
* **Acoes:** botao primario `Re-check health` e botao secundario `Select agy binary...`.

### 6.2 Sidebar de Workspaces e Sessoes
* **Topo:** marca quadrada `8x8px` em `#E59A63` + wordmark `gemini-code` + versao atual (`v0.1.0`).
* **Seletor de Workspace:** botao plano (`#242120`, borda `#383330`) exibindo `workspace.label` e atalho `[w]`; abre popover com `list_workspaces`, botao `+ Add folder` (`add_workspace`) e acao `Remove` (`remove_workspace`, com texto claro de que nao apaga arquivos do disco).
* **Lista de Sessoes (`list_sessions`):**
  * Secao `PINNED` (quando houver) seguida de `SESSIONS` + acao `+ new`.
  * Cada linha exibe titulo truncado (com marcador `*` quando pinada), total de tokens (`usage.totalTokens`) e indicador de tempo ou status critico (`perm` em `#E59A63`, `run` com pulso discreto, `err` em `#EB6F6F`).
  * Sessao ativa: fundo `#2B2725` + barra esquerda `2px solid #E59A63` + texto `#F5F2EE`.
* **Rodape da sidebar:** resumo de saude (`agy <version>` + `auth: ok`) e acesso rapido a `Settings`.
* **Slots reservados para v0.2:** abaixo de `SESSIONS`, link/aba recolhivel futura `EXTENSIONS` (`MCP`, `Plugins`, `Agents`) sem ocupar espaco no v0.1.

### 6.3 Transcript Principal e Fluxo de Turno
1. **Cabecalho da sessao:** titulo (`15px`), caminho completo do workspace (`12px`, `#A69F98`), badge textual de `SessionStatus` (`[IDLE]`, `[RUNNING]`, `[AWAITING PERMISSION]`, `[AWAITING QUESTION]`, `[ERROR]`).
2. **Estado vazio (nova sessao):** sem ilustracoes nem cards de boas-vindas; exibe apenas metadados do workspace, modelo ativo e 3 atalhos reais (`Ctrl+K` comandos, `Shift+Tab` modo, `/` slash commands).
3. **Bloco `YOU`:** prefixo `YOU` em `#E59A63` (`56px`) + texto do prompt + lista compacta de anexos (`attachments`) quando presentes.
4. **Bloco `THINK` (`isThinking: true`):**
   * Recolhido por padrao: `[+] Raciocinio interno (N tokens)` (ou `[+] Thinking...` enquanto em streaming).
   * Expandido: muda para `[-]` e mostra texto em `12.5px` `#B7B0A8` com guia esquerda `1px solid #383330` alinhada a coluna de conteudo.
5. **Bloco `TOOL` (`ToolCallState`):**
   * Linha compacta: prefixo `TOOL` colorido por status (`pending`/`running` `#A69F98`, `done` `#6FCF97`, `awaiting_permission` `#E59A63`, `denied`/`error` `#EB6F6F`), nome da tool (`read_file`, `edit_file`, `run_command`), resumo do alvo e `durationMs` alinhado a direita.
   * Clique expande parametros JSON e `output` (limitado a `280px` de altura com scroll interno e botao `Copy`). Se houver `diff`, renderiza a tabela de diff unificado abaixo.
6. **Bloco `AGY` (`agy://text-delta`):**
   * Prefixo `AGY` em `#A69F98` + resposta renderizada em Markdown (titulos em `#F5F2EE`, listas limpas, blocos de codigo em `#242120` com borda `1px #383330` e botao `Copy` no canto superior direito).
   * Durante streaming (`status === "running"`), exibe cursor de bloco `6x14px` em `#E59A63` ao fim do texto.
7. **Bloco `PERM` (`PermissionRequest`):**
   * Container `#242120`, borda `1px #383330` e `border-left: 3px solid #E59A63`.
   * Cabecalho: `toolName`, `summary` / `diff.path`, contadores `+additions` (`#6FCF97`) e `-deletions` (`#EB6F6F`), `requestId` a direita.
   * Corpo: tabela `FileDiff` unificada (ou bloco JSON formatado dos `parameters` quando `diff === null`).
   * Rodape (`#201D1C`, `border-top: 1px solid #383330`): texto de contexto human-in-the-loop a esquerda + botoes explicitos `Allow once [Y]` (primario `#E59A63`) e `Deny [N]` (secundario `#2B2725`, borda `#4A433F`) a direita.
   * Apos decisao: borda esquerda muda para `#6FCF97` (`Allowed once`) ou `#EB6F6F` (`Denied`), botoes ficam desabilitados/resolvidos preservando o historico visual.
8. **Bloco `ERR` (`agy://session-error` / `AGY_PROCESS_CRASHED`):**
   * Borda esquerda `3px solid #EB6F6F`, fundo `#261A1A`, codigo do erro (`ErrorCode`), mensagem, `details` expansivel, botao `Restart session` (`start_session`) e link `View stderr`.

### 6.4 Composer e Steering
* **Container:** fundo `#201D1C`, borda superior `1px #383330`, input interno `#2B2725` com borda `1px #47403C` (`border-color: #E59A63` em `:focus-within`), raio `3px`.
* **Prefixo:** `>` em `#E59A63` (`700`).
* **Textarea:** auto-expansivel de 1 ate 6 linhas; `Enter` insere quebra ou envia conforme preferencia (`Ctrl+Enter` sempre envia; sugestao padrao: `Enter` envia e `Shift+Enter` quebra linha, com hint claro).
* **Durante execucao (`status === "running"`):**
  * Placeholder muda para `"Enviar steering message para o turno ativo..."` (suportado por `send_prompt`).
  * Botao `Cancel [Esc]` (`cancel_turn`, fundo `#331E1E`, texto `#F29D9D`, borda `#5C2E2E`) fica visivel ao lado do envio.

### 6.5 Statusline TUI (Rodape Fixo)
Altura `30px`, fundo `#141211`, borda superior `1px #383330`, fonte `12px tabular-nums`:
* **Esquerda:**
  * Botao ciclico de modo: `mode:default [Shift+Tab]` (cicla `default` -> `accept-edits` -> `plan` -> `auto` via `update_session_options`).
  * Seletor clicavel de modelo e effort: `gemini-2.5-pro (high)` (abre popover com `list_models` e niveis `low|medium|high|extra|max` quando `supportsEffort === true`).
* **Direita:**
  * Telemetria de tokens (`agy://usage-update`): `in:4,820 out:612 think:1,240 cache:3,100` (em janelas estreitas `< 1080px`, colapsa para `tok:6,672` com tooltip completo).
  * Toggle do drawer de diagnostico: `stderr(N)` (fica em `#E59A63` se aberto ou se houver erro/aviso nao lido).
  * Indicador de update (`UpdateStatus`): aparece somente quando `available === true` (`update vX.Y.Z` em `#8AB4F8`).

### 6.6 Drawer de Diagnostico (`agy://stderr-line`)
* Ancorado entre o transcript e o composer (`height: 180px`, redimensionavel entre `120px` e `320px`).
* Fundo `#141211`, borda superior `1px #383330`.
* Cabecalho de `28px`: `DIAGNOSTICS / agy stderr (N linhas)`, acoes `Clear`, `Copy` e `[fechar]`.
* Linhas em `12px`: timestamp (`#7C756E`), nivel (`INFO` `#7C756E`, `WARN` `#E59A63`, `ERR` `#EB6F6F`), conteudo da linha (`#D8D2CB`). Auto-scroll acompanha novas linhas apenas quando o usuario ja esta no final.

### 6.7 Command Palette (`Ctrl+K`) e Configuracoes
* **Command Palette:** modal central (`540px` largura, `top: 16vh`, fundo `#201D1C`, borda `#4A433F`, raio `4px`) com input de busca no topo e lista navegavel por setas + `Enter` para: trocar sessao, trocar workspace, alterar modelo/effort/modo, iniciar nova sessao, abrir/fechar `stderr`, abrir Settings.
* **Settings & Updater:** painel dedicado dentro do canvas principal (fechavel com `Esc`), contendo caminho customizado do `agy`, verificacao de saude, checagem/instalacao de update (`UpdateStatus`) e preferencias persistidas em SQLite (`get_ui_preference` / `set_ui_preference`).

---

## 7. Especificacao de Componentes e Estados

Todo componente interativo deve implementar os 6 estados abaixo sem excecao:

| Componente | Default | Hover | Focus-visible | Active | Disabled |
| --- | --- | --- | --- | --- | --- |
| **Botao Primario** (`Allow once`, `Send`, `Re-check`) | bg `#E59A63`, fg `#1B1918`, radius `3px`, `h: 30px` | bg `#EEAC7B` | `outline: 2px solid #F5F2EE; outline-offset: 2px` | `transform: translateY(1px)` | bg `#383330`, fg `#7C756E`, cursor `not-allowed` |
| **Botao Secundario** (`Deny`, `Select binary`) | bg `#2B2725`, fg `#F5F2EE`, border `1px #4A433F`, `h: 30px` | bg `#342F2C`, border `#5E5651` | `outline: 2px solid #E59A63; outline-offset: 1px` | bg `#242120` | bg `#201D1C`, fg `#7C756E`, border `#2A2624` |
| **Botao Destrutivo** (`Cancel turn`, `Remove workspace`) | bg `#331E1E`, fg `#F29D9D`, border `1px #5C2E2E`, `h: 30px` | bg `#3F2323`, border `#7A3A3A` | `outline: 2px solid #EB6F6F; outline-offset: 1px` | bg `#2B1818` | opacity `0.45` |
| **Keycap** (`Y`, `N`, `Esc`, `Shift+Tab`) | bg `#1B1918`, fg `#A69F98`, border `1px #383330`, radius `2px`, `11px` | n/a | n/a | n/a | n/a |
| **Input / Textarea** | bg `#2B2725`, fg `#F5F2EE`, border `1px #47403C`, radius `3px` | border `#5E5651` | border `#E59A63`, `outline: none` | igual a focus | bg `#201D1C`, fg `#7C756E` |
| **Linha de Sessao** | bg `transparent`, fg `#A69F98`, `padding: 8px` | bg `#242120`, fg `#F5F2EE` | `outline: 1px solid #E59A63; outline-offset: -1px` | bg `#2B2725` | n/a |

---

## 8. Contrato de Atalhos de Teclado

| Atalho | Contexto | Acao |
| --- | --- | --- |
| `Ctrl+K` | Global | Abrir/fechar Command Palette |
| `Ctrl+B` | Global | Recolher/expandir sidebar de workspaces e sessoes |
| `Ctrl+N` | Global | Iniciar nova sessao no workspace ativo |
| `Ctrl+J` | Global | Abrir/fechar drawer de `stderr` |
| `Shift+Tab` | Global / Composer | Ciclar `ExecutionMode` (`default` -> `accept-edits` -> `plan` -> `auto`) |
| `Ctrl+Enter` | Composer | Enviar prompt ou steering message |
| `Esc` | Turno em execucao | Acionar `cancel_turn` (quando nenhum modal estiver aberto) |
| `Esc` | Modal / Popover / Drawer | Fechar overlay ativo |
| `Y` / `N` | Permissao pendente (fora de inputs) | Responder `allow_once` / `deny` ao `PermissionRequest` ativo |

Regra de seguranca: `Y` e `N` NUNCA disparam quando o foco esta em `INPUT`, `TEXTAREA`, `SELECT` ou `contenteditable`, ou quando alguma tecla modificadora (`Ctrl`, `Alt`, `Meta`) esta pressionada.

---

## 9. Movimento e Acessibilidade

* **Duracao:** `120ms` para mudancas de cor/borda/hover; `160ms ease-out` para abrir/fechar drawer de `stderr` ou popover.
* **Sem coreografia de carregamento:** troca de sessao e abertura da janela sao instantaneas (`0ms`), pois sao acoes de alta frequencia.
* **Reduced Motion:** respeitar `@media (prefers-reduced-motion: reduce)` removendo todas as transicoes e pulsos de status.
* **Acessibilidade:**
  * Regiao do transcript com `role="log"` e `aria-live="polite"`.
  * Bloco `PermissionRequest` com `role="alertdialog"` (ou `aria-live="assertive"` no anuncio de status) para leitores de tela.
  * Todos os botoes apenas com simbolo ou sigla (`[+]`, `[x]`, `stderr(3)`) devem ter `aria-label` descritivo.
  * Contraste minimo WCAG AA (`>= 4.5:1`) mantido em todos os pares texto/fundo interativos.

---

## 10. Anti-Padroes (Proibidos no Gemini Code)

1. Nao usar azul/roxo neon, gradientes de fundo ou texto com gradiente.
2. Nao aplicar `backdrop-filter: blur(...)` em paineis, sidebars ou composer.
3. Nao adicionar sombras (`shadow-md`, `shadow-lg`) em cards de turno, diffs ou sidebar.
4. Nao usar `rounded-xl` ou botoes `rounded-full` (pill) em controles de acao.
5. Nao esconder `Allow once` / `Deny` dentro de menus ou exigir mais de 1 clique/tecla para revisar e decidir uma permissao.
6. Nao exibir contadores de tokens sem `tabular-nums` nem misturar fontes sans-serif aleatorias nos controles.
7. Nao renderizar spinners bloqueando o transcript inteiro durante streaming; mostrar status incremental na linha ativa e na statusline.
