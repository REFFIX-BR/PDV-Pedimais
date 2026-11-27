-- Cada computador da loja vira um caixa (PDV01, PDV02…).

CREATE TABLE IF NOT EXISTS caixaterminais (
    id TEXT PRIMARY KEY,
    companyid TEXT NOT NULL,
    machineid TEXT NOT NULL,
    terminalcode TEXT NOT NULL,
    createdat TEXT NOT NULL,
    lastseenat TEXT NOT NULL,
    CONSTRAINT uq_caixaterminais_company_machine UNIQUE (companyid, machineid),
    CONSTRAINT uq_caixaterminais_company_code UNIQUE (companyid, terminalcode)
);

CREATE TABLE caixasessoes__v3 (
    id TEXT PRIMARY KEY,
    companyid TEXT NOT NULL DEFAULT 'empresa-principal',
    openedat TEXT NOT NULL,
    closedat TEXT NULL,
    openingamount TEXT NOT NULL DEFAULT '0,00',
    closingamount TEXT NOT NULL DEFAULT '0,00',
    operatorid TEXT NOT NULL,
    operatorname TEXT NOT NULL DEFAULT '',
    closedbyid TEXT NOT NULL DEFAULT '',
    closedbyname TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    terminalcode TEXT NOT NULL DEFAULT ''
);

INSERT INTO caixasessoes__v3 (
    id, companyid, openedat, closedat, openingamount, closingamount,
    operatorid, operatorname, closedbyid, closedbyname, note, terminalcode
)
SELECT
    id, companyid, openedat, closedat, openingamount, closingamount,
    operatorid, operatorname, closedbyid, closedbyname, note, ''
FROM caixasessoes;

DROP TABLE caixasessoes;
ALTER TABLE caixasessoes__v3 RENAME TO caixasessoes;
CREATE INDEX IF NOT EXISTS ix_caixasessoes_closedat ON caixasessoes (closedat);
