/**
 * Arquivo: API/NETCORE/Repositories/DatabaseAccess/CaixaAB.cs
 * Objetivo: concentra comandos SQL e persistência de abertura, fechamento e status de caixa.
 * Entradas esperadas: recebe conexão configurada, parâmetros normalizados e executa leitura/escrita no SQL Server.
 */
using HORUSPDV_API.Repositories.DataAccess;

namespace HORUSPDV_API.Repositories.DatabaseAccess;

public class CaixaAB(Connection connection)
{
    public async Task<List<CaixaSessionAD>> ListarSessoesAsync(string companyId)
    {
        await using var db = await connection.OpenConnectionAsync();
        await EnsureTerminalSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            SELECT Id, OpenedAt, ClosedAt, OpeningAmount, ClosingAmount, OperatorId, OperatorName, ClosedByName, Note, TerminalCode
            FROM CaixaSessoes
            WHERE CompanyId = @CompanyId
            ORDER BY OpenedAt DESC;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<CaixaSessionAD>();
        while (await reader.ReadAsync())
        {
            rows.Add(Map(reader));
        }

        return rows;
    }

    public async Task<CaixaSessionAD?> ObterSessaoAbertaAsync(string companyId)
        => (await ListarSessoesAsync(companyId)).FirstOrDefault(item => item.ClosedAt is null);

    public async Task AbrirAsync(
        string id,
        string companyId,
        DateTimeOffset openedAt,
        string openingAmount,
        string operatorId,
        string operatorName,
        string terminalCode)
    {
        await using var db = await connection.OpenConnectionAsync();
        await EnsureTerminalSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            INSERT INTO CaixaSessoes
                (Id, CompanyId, OpenedAt, OpeningAmount, ClosingAmount, OperatorId, OperatorName, ClosedById, ClosedByName, Note, TerminalCode)
            VALUES
                (@Id, @CompanyId, @OpenedAt, @OpeningAmount, '0,00', @OperatorId, @OperatorName, '', '', '', @TerminalCode);
            """,
            db);
        command.Parameters.AddWithValue("@Id", id);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@OpenedAt", openedAt);
        command.Parameters.AddWithValue("@OpeningAmount", openingAmount);
        command.Parameters.AddWithValue("@OperatorId", operatorId);
        command.Parameters.AddWithValue("@OperatorName", operatorName);
        command.Parameters.AddWithValue("@TerminalCode", terminalCode ?? "");
        await command.ExecuteNonQueryAsync();
    }

    public async Task FecharAsync(
        string id,
        string companyId,
        DateTimeOffset closedAt,
        string closingAmount,
        string closedById,
        string closedByName,
        string note)
    {
        await using var db = await connection.OpenConnectionAsync();
        await using var command = new SqlCommand(
            """
            UPDATE CaixaSessoes
               SET ClosedAt = @ClosedAt,
                   ClosingAmount = @ClosingAmount,
                   ClosedById = @ClosedById,
                   ClosedByName = @ClosedByName,
                   Note = @Note
             WHERE Id = @Id AND CompanyId = @CompanyId;
            """,
            db);
        command.Parameters.AddWithValue("@ClosedAt", closedAt);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@ClosingAmount", closingAmount);
        command.Parameters.AddWithValue("@ClosedById", closedById);
        command.Parameters.AddWithValue("@ClosedByName", closedByName);
        command.Parameters.AddWithValue("@Note", note);
        command.Parameters.AddWithValue("@Id", id);
        await command.ExecuteNonQueryAsync();
    }

    public async Task<CaixaTerminalAD> ClaimTerminalAsync(string companyId, string machineId, DateTimeOffset now)
    {
        var normalizedMachine = (machineId ?? "").Trim();
        if (string.IsNullOrWhiteSpace(normalizedMachine) || normalizedMachine.Length > 80)
        {
            throw new InvalidOperationException("Identificador da máquina inválido.");
        }

        await using var db = await connection.OpenConnectionAsync();
        await EnsureTerminalSchemaAsync(db);

        await using (var existingCmd = new SqlCommand(
            """
            SELECT Id, CompanyId, MachineId, TerminalCode, CreatedAt, LastSeenAt
            FROM CaixaTerminais
            WHERE CompanyId = @CompanyId AND MachineId = @MachineId
            LIMIT 1;
            """,
            db))
        {
            existingCmd.Parameters.AddWithValue("@CompanyId", companyId);
            existingCmd.Parameters.AddWithValue("@MachineId", normalizedMachine);
            await using var existingReader = await existingCmd.ExecuteReaderAsync();
            if (await existingReader.ReadAsync())
            {
                var existing = MapTerminal(existingReader);
                await existingReader.CloseAsync();
                await using var touch = new SqlCommand(
                    """
                    UPDATE CaixaTerminais
                       SET LastSeenAt = @LastSeenAt
                     WHERE Id = @Id;
                    """,
                    db);
                touch.Parameters.AddWithValue("@LastSeenAt", now);
                touch.Parameters.AddWithValue("@Id", existing.Id);
                await touch.ExecuteNonQueryAsync();
                existing.LastSeenAt = now;
                return existing;
            }
        }

        var nextCode = await NextTerminalCodeAsync(db, companyId);
        var created = new CaixaTerminalAD
        {
            Id = $"term-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Random.Shared.Next(100, 999)}",
            CompanyId = companyId,
            MachineId = normalizedMachine,
            TerminalCode = nextCode,
            CreatedAt = now,
            LastSeenAt = now
        };

        await using var insert = new SqlCommand(
            """
            INSERT INTO CaixaTerminais
                (Id, CompanyId, MachineId, TerminalCode, CreatedAt, LastSeenAt)
            VALUES
                (@Id, @CompanyId, @MachineId, @TerminalCode, @CreatedAt, @LastSeenAt);
            """,
            db);
        insert.Parameters.AddWithValue("@Id", created.Id);
        insert.Parameters.AddWithValue("@CompanyId", created.CompanyId);
        insert.Parameters.AddWithValue("@MachineId", created.MachineId);
        insert.Parameters.AddWithValue("@TerminalCode", created.TerminalCode);
        insert.Parameters.AddWithValue("@CreatedAt", created.CreatedAt);
        insert.Parameters.AddWithValue("@LastSeenAt", created.LastSeenAt);
        try
        {
            await insert.ExecuteNonQueryAsync();
            return created;
        }
        catch
        {
            // Corrida: outra requisição do mesmo PC já claimou.
            await using var retry = new SqlCommand(
                """
                SELECT Id, CompanyId, MachineId, TerminalCode, CreatedAt, LastSeenAt
                FROM CaixaTerminais
                WHERE CompanyId = @CompanyId AND MachineId = @MachineId
                LIMIT 1;
                """,
                db);
            retry.Parameters.AddWithValue("@CompanyId", companyId);
            retry.Parameters.AddWithValue("@MachineId", normalizedMachine);
            await using var retryReader = await retry.ExecuteReaderAsync();
            if (await retryReader.ReadAsync())
            {
                return MapTerminal(retryReader);
            }

            throw;
        }
    }

    public async Task<List<CaixaMovimentoAD>> ListarMovimentosAsync(string companyId, string sessionId)
    {
        await using var db = await connection.OpenConnectionAsync();
        await using var command = new SqlCommand(
            """
            SELECT Id, SessionId, MovementType, Amount, Reason, OperatorName, CreatedAt
            FROM CaixaMovimentos
            WHERE CompanyId = @CompanyId AND SessionId = @SessionId
            ORDER BY CreatedAt DESC;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@SessionId", sessionId);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<CaixaMovimentoAD>();
        while (await reader.ReadAsync())
        {
            rows.Add(new CaixaMovimentoAD
            {
                Id = ReadString(reader, "Id"),
                SessionId = ReadString(reader, "SessionId"),
                MovementType = ReadString(reader, "MovementType"),
                Amount = ReadString(reader, "Amount"),
                Reason = ReadString(reader, "Reason"),
                OperatorName = ReadString(reader, "OperatorName"),
                CreatedAt = reader.GetDateTimeOffset(reader.GetOrdinal("CreatedAt"))
            });
        }

        return rows;
    }

    public async Task<List<CaixaVendaAD>> ListarVendasDaSessaoAsync(
        string companyId,
        DateTimeOffset openedAt,
        DateTimeOffset? closedAt,
        string operatorName)
    {
        var drawerStillOpen = closedAt is null;
        await using var db = await connection.OpenConnectionAsync();
        await using var command = new SqlCommand(
            $"""
            SELECT SaleNumber, PaymentType, TotalAmount, RefundedAmount, OperatorName, SaleDate
            FROM Vendas
            WHERE CompanyId = @CompanyId
              AND SaleDate >= @OpenedAt
              {(drawerStillOpen ? "" : "AND SaleDate <= @ClosedAt")}
              AND OperatorName = @OperatorName
            ORDER BY SaleDate DESC;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@OpenedAt", openedAt);
        if (!drawerStillOpen) command.Parameters.AddWithValue("@ClosedAt", closedAt!.Value);
        command.Parameters.AddWithValue("@OperatorName", operatorName);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<CaixaVendaAD>();
        while (await reader.ReadAsync())
        {
            rows.Add(new CaixaVendaAD
            {
                SaleNumber = ReadString(reader, "SaleNumber"),
                PaymentType = ReadString(reader, "PaymentType"),
                TotalAmount = ReadString(reader, "TotalAmount"),
                RefundedAmount = ReadString(reader, "RefundedAmount"),
                OperatorName = ReadString(reader, "OperatorName"),
                SaleDate = reader.GetDateTimeOffset(reader.GetOrdinal("SaleDate"))
            });
        }

        return rows;
    }

    public async Task<List<CaixaItemLucroAD>> ListarItensDaSessaoAsync(
        string companyId,
        DateTimeOffset openedAt,
        DateTimeOffset? closedAt,
        string operatorName)
    {
        var drawerStillOpen = closedAt is null;
        await using var db = await connection.OpenConnectionAsync();
        await using var command = new SqlCommand(
            $"""
            SELECT i.Quantity - COALESCE(i.ReturnedQuantity, 0) AS Quantity, i.Quantity AS SoldQuantity, i.ItemTotal, p.ProductUnitPrice
            FROM Vendas v
            INNER JOIN VendaItens i ON i.VendaId = v.Id
            LEFT JOIN Produtos p ON p.CompanyId = v.CompanyId AND p.ProductCode = i.ProductCode
            WHERE v.CompanyId = @CompanyId
              AND v.OperatorName = @OperatorName
              AND v.SaleDate >= @OpenedAt
              {(drawerStillOpen ? "" : "AND v.SaleDate <= @ClosedAt")};
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@OpenedAt", openedAt);
        if (!drawerStillOpen) command.Parameters.AddWithValue("@ClosedAt", closedAt!.Value);
        command.Parameters.AddWithValue("@OperatorName", operatorName);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<CaixaItemLucroAD>();
        while (await reader.ReadAsync())
        {
            rows.Add(new CaixaItemLucroAD
            {
                Quantity = reader.GetDecimal(reader.GetOrdinal("Quantity")),
                SoldQuantity = reader.GetDecimal(reader.GetOrdinal("SoldQuantity")),
                ItemTotal = ReadString(reader, "ItemTotal"),
                UnitCost = ReadString(reader, "ProductUnitPrice")
            });
        }

        return rows;
    }

    public async Task<List<string>> ListarVendasDinheiroAsync(string companyId, DateTimeOffset openedAt)
    {
        await using var db = await connection.OpenConnectionAsync();
        await using var command = new SqlCommand(
            """
            SELECT TotalAmount
            FROM Vendas
            WHERE CompanyId = @CompanyId
              AND PaymentType = 'dinheiro'
              AND SaleDate >= @OpenedAt;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@OpenedAt", openedAt);
        await using var reader = await command.ExecuteReaderAsync();
        var totals = new List<string>();
        while (await reader.ReadAsync())
        {
            totals.Add(ReadString(reader, "TotalAmount"));
        }

        return totals;
    }

    public async Task InserirMovimentoAsync(
        string id,
        string companyId,
        string sessionId,
        string movementType,
        string amount,
        string reason,
        string operatorId,
        string operatorName,
        DateTimeOffset createdAt)
    {
        await using var db = await connection.OpenConnectionAsync();
        await using var command = new SqlCommand(
            """
            INSERT INTO CaixaMovimentos
                (Id, CompanyId, SessionId, MovementType, Amount, Reason, OperatorId, OperatorName, CreatedAt)
            VALUES
                (@Id, @CompanyId, @SessionId, @MovementType, @Amount, @Reason, @OperatorId, @OperatorName, @CreatedAt);
            """,
            db);
        command.Parameters.AddWithValue("@Id", id);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@SessionId", sessionId);
        command.Parameters.AddWithValue("@MovementType", movementType);
        command.Parameters.AddWithValue("@Amount", amount);
        command.Parameters.AddWithValue("@Reason", reason);
        command.Parameters.AddWithValue("@OperatorId", operatorId);
        command.Parameters.AddWithValue("@OperatorName", operatorName);
        command.Parameters.AddWithValue("@CreatedAt", createdAt);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<string> NextTerminalCodeAsync(SqlConnection db, string companyId)
    {
        await using var command = new SqlCommand(
            """
            SELECT TerminalCode
            FROM CaixaTerminais
            WHERE CompanyId = @CompanyId;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        await using var reader = await command.ExecuteReaderAsync();
        var used = new HashSet<int>();
        while (await reader.ReadAsync())
        {
            var code = ReadString(reader, "TerminalCode");
            if (code.StartsWith("PDV", StringComparison.OrdinalIgnoreCase)
                && int.TryParse(code[3..], out var number)
                && number > 0)
            {
                used.Add(number);
            }
        }

        var next = 1;
        while (used.Contains(next)) next++;
        return $"PDV{next:00}";
    }

    private static async Task EnsureTerminalSchemaAsync(SqlConnection db)
    {
        await using var command = new SqlCommand(
            """
            ALTER TABLE CaixaSessoes ADD COLUMN IF NOT EXISTS TerminalCode varchar(20) NOT NULL DEFAULT '';
            CREATE TABLE IF NOT EXISTS CaixaTerminais (
                Id varchar(40) PRIMARY KEY,
                CompanyId varchar(40) NOT NULL,
                MachineId varchar(80) NOT NULL,
                TerminalCode varchar(20) NOT NULL,
                CreatedAt timestamptz NOT NULL DEFAULT now(),
                LastSeenAt timestamptz NOT NULL DEFAULT now()
            );
            CREATE UNIQUE INDEX IF NOT EXISTS uq_caixaterminais_company_machine
                ON CaixaTerminais (CompanyId, MachineId);
            CREATE UNIQUE INDEX IF NOT EXISTS uq_caixaterminais_company_code
                ON CaixaTerminais (CompanyId, TerminalCode);
            """,
            db);
        await command.ExecuteNonQueryAsync();
    }

    private static CaixaSessionAD Map(SqlDataReader reader) => new()
    {
        Id = ReadString(reader, "Id"),
        OpenedAt = reader.GetDateTimeOffset(reader.GetOrdinal("OpenedAt")),
        ClosedAt = reader.IsDBNull(reader.GetOrdinal("ClosedAt"))
            ? null
            : reader.GetDateTimeOffset(reader.GetOrdinal("ClosedAt")),
        OpeningAmount = ReadString(reader, "OpeningAmount"),
        ClosingAmount = ReadString(reader, "ClosingAmount"),
        OperatorId = ReadString(reader, "OperatorId"),
        OperatorName = ReadString(reader, "OperatorName"),
        ClosedByName = ReadString(reader, "ClosedByName"),
        Note = ReadString(reader, "Note"),
        TerminalCode = HasColumn(reader, "TerminalCode") ? ReadString(reader, "TerminalCode") : ""
    };

    private static CaixaTerminalAD MapTerminal(SqlDataReader reader) => new()
    {
        Id = ReadString(reader, "Id"),
        CompanyId = ReadString(reader, "CompanyId"),
        MachineId = ReadString(reader, "MachineId"),
        TerminalCode = ReadString(reader, "TerminalCode"),
        CreatedAt = reader.GetDateTimeOffset(reader.GetOrdinal("CreatedAt")),
        LastSeenAt = reader.GetDateTimeOffset(reader.GetOrdinal("LastSeenAt"))
    };

    private static bool HasColumn(SqlDataReader reader, string name)
    {
        for (var i = 0; i < reader.FieldCount; i++)
        {
            if (string.Equals(reader.GetName(i), name, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private static string ReadString(SqlDataReader reader, string name)
    {
        var ordinal = reader.GetOrdinal(name);
        return reader.IsDBNull(ordinal) ? string.Empty : reader.GetString(ordinal);
    }
}
