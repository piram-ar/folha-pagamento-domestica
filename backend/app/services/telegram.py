"""Envio de mensagens por um bot do Telegram (API HTTP oficial, só com a biblioteca padrão).

O token vai na URL: nenhuma mensagem de erro daqui pode citar o endereço chamado.
"""
import json
import urllib.error
import urllib.request

API = "https://api.telegram.org"
TAMANHO_MAXIMO = 4096
ERROS = {
    401: "token recusado pelo Telegram. Copie de novo o token do BotFather",
    404: "token recusado pelo Telegram. Copie de novo o token do BotFather",
    409: "este bot já está ligado a outro sistema (webhook). Crie um bot só para a folha",
}


class ErroTelegram(Exception):
    pass


def _chamar(token: str, metodo: str, dados: dict | None = None):
    pedido = urllib.request.Request(
        f"{API}/bot{token}/{metodo}", data=json.dumps(dados or {}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(pedido, timeout=20) as resposta:
            return json.load(resposta)["result"]
    except urllib.error.HTTPError as erro:
        if erro.code in ERROS:
            raise ErroTelegram(ERROS[erro.code]) from None
        try:
            motivo = json.load(erro).get("description")
        except (ValueError, AttributeError):
            motivo = None
        raise ErroTelegram(motivo or f"o Telegram respondeu com o erro {erro.code}") from None
    except (OSError, ValueError, KeyError):  # sem internet, tempo esgotado, resposta estranha
        raise ErroTelegram("sem resposta do Telegram. Confira a internet do servidor") from None


def _nome(conversa: dict) -> str:
    pessoa = " ".join(p for p in (conversa.get("first_name"), conversa.get("last_name")) if p)
    nome = conversa.get("title") or pessoa or "Sem nome"
    if conversa.get("username"):
        nome += f" (@{conversa['username']})"
    return nome[:120]


def listar_conversas(token: str) -> tuple[str, list[dict]]:
    """Nome de usuário do bot e quem falou com ele nas últimas 24 h (o Telegram não guarda por mais tempo)."""
    bot = _chamar(token, "getMe")["username"]
    conversas = {}
    for novidade in _chamar(token, "getUpdates", {"limit": 100}):
        for tipo in ("message", "channel_post", "my_chat_member"):
            conversa = novidade.get(tipo, {}).get("chat")
            if conversa:
                conversas[conversa["id"]] = {"id": conversa["id"], "nome": _nome(conversa)}
    return bot, list(conversas.values())


def enviar(token: str | None, conversas: list[dict] | None, texto: str) -> str | None:
    """Envia a todas as conversas. Se só algumas falharem, devolve o motivo (quem recebeu não recebe de novo);
    se todas falharem, lança ErroTelegram."""
    if not token or not conversas:
        raise ErroTelegram("conecte o bot e escolha ao menos uma conversa")
    falhas = []
    for conversa in conversas:
        try:
            for i in range(0, len(texto), TAMANHO_MAXIMO):
                _chamar(token, "sendMessage", {"chat_id": conversa["id"], "text": texto[i:i + TAMANHO_MAXIMO]})
        except ErroTelegram as erro:
            falhas.append(f"{conversa['nome']}: {erro}")
    if len(falhas) == len(conversas):
        raise ErroTelegram("; ".join(falhas))
    return "; ".join(falhas) or None
