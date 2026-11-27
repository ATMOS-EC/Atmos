from app.config import ESTACAO_PADRAO
from app.database import obter_conexao
from app.models.localizacao import (
    ID_LOCALIZACAO_PADRAO,
    IDS_LOCALIZACOES_FIXAS,
    LOCALIZACOES_FIXAS,
)

_esquema_verificado = False

DDL_COMANDOS_LOCALIZACOES = (
    """
    CREATE TABLE IF NOT EXISTS localizacoes (
        id INTEGER PRIMARY KEY,
        nome VARCHAR(120) NOT NULL,
        latitude DOUBLE PRECISION NOT NULL,
        longitude DOUBLE PRECISION NOT NULL,
        criado_em TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
    """,
    """
    CREATE TABLE IF NOT EXISTS estacao_localizacao_ativa (
        estacao_id VARCHAR(20) PRIMARY KEY,
        localizacao_id INTEGER REFERENCES localizacoes(id) ON DELETE SET NULL,
        atualizado_em TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
    """,
    "ALTER TABLE leituras DROP COLUMN IF EXISTS chuva;",
    """
    ALTER TABLE leituras
    ADD COLUMN IF NOT EXISTS localizacao_id INTEGER REFERENCES localizacoes(id) ON DELETE SET NULL;
    """,
    """
    CREATE INDEX IF NOT EXISTS idx_leituras_localizacao_id
    ON leituras (localizacao_id);
    """,
)


def garantir_tabelas_na_conexao(conexao) -> None:
    global _esquema_verificado
    if _esquema_verificado:
        return

    for comando_ddl in DDL_COMANDOS_LOCALIZACOES:
        conexao.execute(comando_ddl)

    for loc in LOCALIZACOES_FIXAS:
        conexao.execute(
            """
            INSERT INTO localizacoes (id, nome, latitude, longitude)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET
                nome = EXCLUDED.nome,
                latitude = EXCLUDED.latitude,
                longitude = EXCLUDED.longitude;
            """,
            (loc["id"], loc["nome"], loc["latitude"], loc["longitude"]),
        )

    conexao.execute("DELETE FROM localizacoes WHERE id NOT IN (1, 2);")

    conexao.execute(
        """
        INSERT INTO estacao_localizacao_ativa (estacao_id, localizacao_id, atualizado_em)
        VALUES (%s, %s, CURRENT_TIMESTAMP)
        ON CONFLICT (estacao_id) DO UPDATE SET
            localizacao_id = COALESCE(estacao_localizacao_ativa.localizacao_id, EXCLUDED.localizacao_id);
        """,
        (ESTACAO_PADRAO, ID_LOCALIZACAO_PADRAO),
    )

    if hasattr(conexao, "commit"):
        conexao.commit()

    _esquema_verificado = True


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
                COALESCE(ela.localizacao_id, %s) = loc.id AS ativa,
                (
                    SELECT COUNT(*)
                    FROM leituras l
                    WHERE l.estacao_id = %s
                      AND l.localizacao_id = loc.id
                ) AS total_leituras
            FROM localizacoes loc
            LEFT JOIN estacao_localizacao_ativa ela
                ON ela.estacao_id = %s
            WHERE loc.id IN (1, 2)
            ORDER BY loc.id ASC;
            """,
            (ID_LOCALIZACAO_PADRAO, estacao_id, estacao_id),
        ).fetchall()


def obter_localizacao_ativa(estacao_id: str) -> dict | None:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        linha = conexao.execute(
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
        if linha:
            return linha

        return conexao.execute(
            """
            SELECT id, nome, latitude, longitude, criado_em
            FROM localizacoes
            WHERE id = %s;
            """,
            (ID_LOCALIZACAO_PADRAO,),
        ).fetchone()


def definir_localizacao_ativa(estacao_id: str, localizacao_id: int) -> dict | None:
    if localizacao_id not in IDS_LOCALIZACOES_FIXAS:
        return None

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
