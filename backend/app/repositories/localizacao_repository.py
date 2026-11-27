from app.database import obter_conexao

_esquema_verificado = False

DDL_LOCALIZACOES = """
CREATE TABLE IF NOT EXISTS localizacoes (
    id SERIAL PRIMARY KEY,
    nome VARCHAR(120) NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    criado_em TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS estacao_localizacao_ativa (
    estacao_id VARCHAR(20) PRIMARY KEY,
    localizacao_id INTEGER REFERENCES localizacoes(id) ON DELETE SET NULL,
    atualizado_em TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE leituras
ADD COLUMN IF NOT EXISTS localizacao_id INTEGER REFERENCES localizacoes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leituras_localizacao_id
ON leituras (localizacao_id);
"""


def garantir_tabelas_na_conexao(conexao) -> None:
    global _esquema_verificado
    if _esquema_verificado:
        return
    conexao.execute(DDL_LOCALIZACOES)
    _esquema_verificado = True


def criar_localizacao(nome: str, latitude: float, longitude: float) -> dict:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        return conexao.execute(
            """
            INSERT INTO localizacoes (nome, latitude, longitude)
            VALUES (%s, %s, %s)
            RETURNING id, nome, latitude, longitude, criado_em;
            """,
            (nome, latitude, longitude),
        ).fetchone()


def listar_localizacoes(estacao_id: str) -> list[dict]:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        return conexao.execute(
            """
            SELECT
                loc.id,
                loc.nome,
                loc.latitude,
                loc.longitude,
                loc.criado_em,
                COALESCE(ela.localizacao_id = loc.id, FALSE) AS ativa,
                (
                    SELECT COUNT(*)
                    FROM leituras l
                    WHERE l.estacao_id = %s
                      AND l.localizacao_id = loc.id
                ) AS total_leituras
            FROM localizacoes loc
            LEFT JOIN estacao_localizacao_ativa ela
                ON ela.estacao_id = %s
            ORDER BY ativa DESC, loc.nome ASC, loc.id DESC;
            """,
            (estacao_id, estacao_id),
        ).fetchall()


def obter_localizacao_ativa(estacao_id: str) -> dict | None:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        return conexao.execute(
            """
            SELECT
                loc.id,
                loc.nome,
                loc.latitude,
                loc.longitude,
                loc.criado_em,
                ela.estacao_id,
                ela.atualizado_em
            FROM estacao_localizacao_ativa ela
            JOIN localizacoes loc ON loc.id = ela.localizacao_id
            WHERE ela.estacao_id = %s;
            """,
            (estacao_id,),
        ).fetchone()


def definir_localizacao_ativa(estacao_id: str, localizacao_id: int) -> dict | None:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        existe = conexao.execute(
            "SELECT id, nome, latitude, longitude, criado_em FROM localizacoes WHERE id = %s;",
            (localizacao_id,),
        ).fetchone()
        if not existe:
            return None

        conexao.execute(
            """
            INSERT INTO estacao_localizacao_ativa (estacao_id, localizacao_id, atualizado_em)
            VALUES (%s, %s, CURRENT_TIMESTAMP)
            ON CONFLICT (estacao_id)
            DO UPDATE SET
                localizacao_id = EXCLUDED.localizacao_id,
                atualizado_em = CURRENT_TIMESTAMP;
            """,
            (estacao_id, localizacao_id),
        )
        return {**existe, "estacao_id": estacao_id, "ativa": True}


def limpar_localizacao_ativa(estacao_id: str) -> None:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        conexao.execute(
            "DELETE FROM estacao_localizacao_ativa WHERE estacao_id = %s;",
            (estacao_id,),
        )


def excluir_localizacao(localizacao_id: int) -> bool:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        removido = conexao.execute(
            "DELETE FROM localizacoes WHERE id = %s RETURNING id;",
            (localizacao_id,),
        ).fetchone()
        return removido is not None
