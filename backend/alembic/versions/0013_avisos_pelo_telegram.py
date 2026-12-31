"""avisos de pagamento pelo Telegram

Revision ID: 0013
Revises: 0012

- config_notificacoes: token do bot, conversas que recebem e situação do último envio.
- notificacoes_enviadas.canal: e-mail e Telegram têm controle próprio de "já enviado". O canal entra na
  restrição de unicidade, e o SQLite só muda isso recriando a tabela. Os avisos já gravados eram de e-mail.
"""
from alembic import op

revision = '0013'
down_revision = '0012'
branch_labels = None
depends_on = None

COLUNAS = 'id, trabalhador_id, tipo, data_pagamento, antecedencia, enviado_em'


def _recriar(com_canal: bool) -> None:
    canal = "canal VARCHAR(30) NOT NULL DEFAULT 'email'," if com_canal else ''
    op.execute(f"""
        CREATE TABLE notificacoes_enviadas_nova (
            id INTEGER NOT NULL PRIMARY KEY,
            trabalhador_id INTEGER NOT NULL,
            tipo VARCHAR(30) NOT NULL,
            data_pagamento DATE NOT NULL,
            antecedencia INTEGER NOT NULL,
            {canal}
            enviado_em DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
            FOREIGN KEY(trabalhador_id) REFERENCES trabalhadores (id) ON DELETE CASCADE,
            UNIQUE (trabalhador_id, tipo, data_pagamento, antecedencia{', canal' if com_canal else ''})
        )""")
    filtro = '' if com_canal else " WHERE canal = 'email'"
    op.execute(f'INSERT INTO notificacoes_enviadas_nova ({COLUNAS}) SELECT {COLUNAS} FROM notificacoes_enviadas{filtro}')
    op.execute('DROP TABLE notificacoes_enviadas')
    op.execute('ALTER TABLE notificacoes_enviadas_nova RENAME TO notificacoes_enviadas')
    op.execute('CREATE INDEX ix_notificacoes_enviadas_trabalhador_id ON notificacoes_enviadas (trabalhador_id)')


NOVAS = ['telegram_ativo BOOLEAN NOT NULL DEFAULT 0', 'telegram_token VARCHAR(120)', 'telegram_conversas JSON',
         'telegram_valores BOOLEAN NOT NULL DEFAULT 0', 'telegram_ultimo_envio_em DATETIME', 'telegram_ultimo_erro TEXT']


def upgrade() -> None:
    for coluna in NOVAS:
        op.execute(f'ALTER TABLE config_notificacoes ADD COLUMN {coluna}')
    _recriar(com_canal=True)


def downgrade() -> None:
    _recriar(com_canal=False)
    for coluna in reversed(NOVAS):
        op.execute(f'ALTER TABLE config_notificacoes DROP COLUMN {coluna.split()[0]}')
