import type { ErrorCode, ErrorPayload } from "./ipc";

export interface ErrorPresentation {
  code: ErrorCode;
  title: string;
  description: string;
  recoveryHint: string;
  recoverable: boolean;
}

const ERROR_CATALOG: Record<ErrorCode, Omit<ErrorPresentation, "code">> = {
  AGY_NOT_FOUND: {
    title: "Binario agy nao encontrado",
    description: "O executavel oficial do Antigravity CLI (agy) nao foi localizado no PATH nem no caminho configurado.",
    recoveryHint: "Selecione manualmente o caminho do agy.exe ou instale o Antigravity CLI e clique em Re-check.",
    recoverable: true,
  },
  AGY_NOT_AUTHENTICATED: {
    title: "Autenticacao do agy necessaria",
    description: "Sua sessao local do Antigravity CLI expirou ou ainda nao foi autenticada no keyring.",
    recoveryHint: "Execute `agy` ou `agy acp --login` em um terminal para autenticar e clique em Re-check.",
    recoverable: true,
  },
  AGY_VERSION_UNSUPPORTED: {
    title: "Versao do agy sem suporte a ACP",
    description: "A versao instalada do agy nao respondeu ao comando `agy acp --help`.",
    recoveryHint: "Atualize o CLI executando `agy update` no terminal e refaca a verificacao.",
    recoverable: true,
  },
  AGY_PROCESS_CRASHED: {
    title: "Processo agy acp encerrado inesperadamente",
    description: "O subprocesso oculto do agy fechou durante a sessao. Ferramentas em andamento foram interrompidas.",
    recoveryHint: "Use Restart session para iniciar um novo processo limpo ou inspecione o drawer de stderr.",
    recoverable: true,
  },
  AGY_TIMEOUT: {
    title: "Tempo limite excedido (timeout)",
    description: "O processo agy acp demorou alem do limite esperado para responder a requisicao JSON-RPC.",
    recoveryHint: "Tente reenviar ou reinicie a sessao caso o processo continue sem resposta.",
    recoverable: true,
  },
  AGY_PROTOCOL_ERROR: {
    title: "Falha de protocolo JSON-RPC",
    description: "Um frame malformado ou inesperado foi recebido do stdout do agy.",
    recoveryHint: "A interface segue operacional. Verifique o drawer de stderr para detalhes tecnicos.",
    recoverable: true,
  },
  WORKSPACE_NOT_FOUND: {
    title: "Pasta de workspace nao encontrada",
    description: "O diretorio selecionado nao existe ou nao esta acessivel no sistema de arquivos.",
    recoveryHint: "Adicione uma pasta valida ou remova o workspace obsoleto da lista.",
    recoverable: true,
  },
  SESSION_NOT_FOUND: {
    title: "Sessao ativa nao encontrada",
    description: "A sessao referenciada ja foi encerrada ou nao existe mais no gerenciador do Core.",
    recoveryHint: "Inicie uma nova sessao ou reabra a conversa pela barra lateral.",
    recoverable: true,
  },
  TURN_ALREADY_RUNNING: {
    title: "Turno ja em execucao",
    description: "Ja existe uma geracao ativa nesta sessao.",
    recoveryHint: "Aguarde a conclusao, envie um steering ou pressione Esc para cancelar o turno atual.",
    recoverable: true,
  },
  STORAGE_ERROR: {
    title: "Erro no armazenamento local (SQLite)",
    description: "Nao foi possivel ler ou gravar metadados de UI em %APPDATA%.",
    recoveryHint: "Verifique permissoes de escrita na pasta de dados do aplicativo e tente novamente.",
    recoverable: true,
  },
  INVALID_INPUT: {
    title: "Entrada invalida",
    description: "Os parametros enviados ao Core nao passaram na validacao.",
    recoveryHint: "Revise o campo informado e tente novamente.",
    recoverable: true,
  },
};

export function describeError(error: ErrorPayload): ErrorPresentation {
  const entry = ERROR_CATALOG[error.code];
  return {
    code: error.code,
    title: entry.title,
    description: error.message || entry.description,
    recoveryHint: entry.recoveryHint,
    recoverable: entry.recoverable,
  };
}

export function normalizeUnknownError(err: unknown): ErrorPayload {
  if (isErrorPayload(err)) {
    return err;
  }
  if (typeof err === "string") {
    try {
      const parsed = JSON.parse(err) as unknown;
      if (isErrorPayload(parsed)) {
        return parsed;
      }
    } catch {
      // Fall through to plain message
    }
    return {
      code: "AGY_PROTOCOL_ERROR",
      message: err,
      details: null,
    };
  }
  if (err instanceof Error) {
    return {
      code: "AGY_PROTOCOL_ERROR",
      message: err.message,
      details: null,
    };
  }
  return {
    code: "AGY_PROTOCOL_ERROR",
    message: "Erro inesperado ao comunicar com o Core.",
    details: String(err),
  };
}

function isErrorPayload(value: unknown): value is ErrorPayload {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.code === "string" &&
    record.code in ERROR_CATALOG &&
    typeof record.message === "string"
  );
}
