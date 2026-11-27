/**
 * Arquivo: API/NETCORE/Repositories/DatabaseAccess/ScaleAB.cs
 * Objetivo: persiste configuração, vínculos PLU e logs da integração de balança.
 */
using HORUSPDV_API.Models.Requests;
using HORUSPDV_API.Repositories.DataAccess;

namespace HORUSPDV_API.Repositories.DatabaseAccess;

public class ScaleAB(Connection connection)
{
    public async Task<ScaleConfigAD> GetConfigAsync(string companyId)
    {
        await using var db = await connection.OpenConnectionAsync();
        await EnsureSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            SELECT CompanyId, Enabled, Adapter, Prefix, PluDigits, PayloadDigits, PayloadMode, DepartmentDefault, UpdatedAt
            FROM ScaleConfigs
            WHERE CompanyId = @CompanyId
            LIMIT 1;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        await using var reader = await command.ExecuteReaderAsync();
        if (await reader.ReadAsync())
        {
            return MapConfig(reader);
        }

        return new ScaleConfigAD
        {
            CompanyId = companyId,
            Enabled = false,
            Adapter = "file",
            Prefix = "2",
            PluDigits = 6,
            PayloadDigits = 5,
            PayloadMode = "value",
            DepartmentDefault = 1,
            UpdatedAt = DateTimeOffset.Now
        };
    }

    public async Task<ScaleConfigAD> SaveConfigAsync(string companyId, ScaleConfigRequest request)
    {
        var adapter = NormalizeAdapter(request.Adapter);
        var prefix = string.IsNullOrWhiteSpace(request.Prefix) ? "2" : request.Prefix.Trim()[..1];
        var pluDigits = request.PluDigits is 4 or 5 or 6 ? request.PluDigits : 6;
        var payloadDigits = request.PayloadDigits is 5 or 6 or 7 ? request.PayloadDigits : 5;
        if (1 + pluDigits + payloadDigits + 1 != 13)
        {
            throw new InvalidOperationException("PLU + carga devem somar 11 dígitos no EAN-13 (além do prefixo e do DV).");
        }

        var payloadMode = string.Equals(request.PayloadMode, "weight", StringComparison.OrdinalIgnoreCase)
            ? "weight"
            : "value";
        var department = Math.Clamp(request.DepartmentDefault <= 0 ? 1 : request.DepartmentDefault, 1, 99);
        var now = DateTimeOffset.Now;

        await using var db = await connection.OpenConnectionAsync();
        await EnsureSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            INSERT INTO ScaleConfigs
                (CompanyId, Enabled, Adapter, Prefix, PluDigits, PayloadDigits, PayloadMode, DepartmentDefault, UpdatedAt)
            VALUES
                (@CompanyId, @Enabled, @Adapter, @Prefix, @PluDigits, @PayloadDigits, @PayloadMode, @DepartmentDefault, @UpdatedAt)
            ON CONFLICT (CompanyId) DO UPDATE SET
                Enabled = EXCLUDED.Enabled,
                Adapter = EXCLUDED.Adapter,
                Prefix = EXCLUDED.Prefix,
                PluDigits = EXCLUDED.PluDigits,
                PayloadDigits = EXCLUDED.PayloadDigits,
                PayloadMode = EXCLUDED.PayloadMode,
                DepartmentDefault = EXCLUDED.DepartmentDefault,
                UpdatedAt = EXCLUDED.UpdatedAt;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@Enabled", request.Enabled);
        command.Parameters.AddWithValue("@Adapter", adapter);
        command.Parameters.AddWithValue("@Prefix", prefix);
        command.Parameters.AddWithValue("@PluDigits", pluDigits);
        command.Parameters.AddWithValue("@PayloadDigits", payloadDigits);
        command.Parameters.AddWithValue("@PayloadMode", payloadMode);
        command.Parameters.AddWithValue("@DepartmentDefault", department);
        command.Parameters.AddWithValue("@UpdatedAt", now);
        await command.ExecuteNonQueryAsync();
        return await GetConfigAsync(companyId);
    }

    public async Task<List<ScalePluLinkAD>> ListLinksAsync(string companyId)
    {
        await using var db = await connection.OpenConnectionAsync();
        await EnsureSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            SELECT Id, CompanyId, ProductId, ProductCode, Plu, Description, SaleType, Active, LastSyncAt, LastSyncStatus, UpdatedAt
            FROM ScalePluLinks
            WHERE CompanyId = @CompanyId
            ORDER BY Plu;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<ScalePluLinkAD>();
        while (await reader.ReadAsync())
        {
            rows.Add(MapLink(reader));
        }

        return rows;
    }

    public async Task<ScalePluLinkAD> UpsertLinkAsync(string companyId, ScalePluLinkRequest request)
    {
        var productId = (request.ProductId ?? "").Trim();
        var productCode = (request.ProductCode ?? "").Trim();
        var plu = NormalizePlu(request.Plu);
        if (string.IsNullOrWhiteSpace(productId) || string.IsNullOrWhiteSpace(productCode))
        {
            throw new InvalidOperationException("Informe o produto para vincular o PLU.");
        }

        if (string.IsNullOrWhiteSpace(plu))
        {
            throw new InvalidOperationException("Informe o PLU (até 6 dígitos).");
        }

        var saleType = request.SaleType is >= 0 and <= 5 ? request.SaleType : 0;
        var description = (request.Description ?? "").Trim();
        if (description.Length > 50) description = description[..50];
        var now = DateTimeOffset.Now;
        var id = $"splu-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";

        await using var db = await connection.OpenConnectionAsync();
        await EnsureSchemaAsync(db);

        string? existingId = null;
        await using (var byProduct = new SqlCommand(
            """
            SELECT Id FROM ScalePluLinks
            WHERE CompanyId = @CompanyId AND ProductId = @ProductId
            LIMIT 1;
            """,
            db))
        {
            byProduct.Parameters.AddWithValue("@CompanyId", companyId);
            byProduct.Parameters.AddWithValue("@ProductId", productId);
            existingId = await byProduct.ExecuteScalarAsync() as string;
        }

        if (string.IsNullOrWhiteSpace(existingId))
        {
            await using var byPlu = new SqlCommand(
                """
                SELECT Id FROM ScalePluLinks
                WHERE CompanyId = @CompanyId AND Plu = @Plu
                LIMIT 1;
                """,
                db);
            byPlu.Parameters.AddWithValue("@CompanyId", companyId);
            byPlu.Parameters.AddWithValue("@Plu", plu);
            existingId = await byPlu.ExecuteScalarAsync() as string;
        }

        try
        {
            if (!string.IsNullOrWhiteSpace(existingId))
            {
                id = existingId;
                await using var update = new SqlCommand(
                    """
                    UPDATE ScalePluLinks
                       SET ProductId = @ProductId,
                           ProductCode = @ProductCode,
                           Plu = @Plu,
                           Description = @Description,
                           SaleType = @SaleType,
                           Active = @Active,
                           UpdatedAt = @UpdatedAt
                     WHERE Id = @Id AND CompanyId = @CompanyId;
                    """,
                    db);
                update.Parameters.AddWithValue("@Id", id);
                update.Parameters.AddWithValue("@CompanyId", companyId);
                update.Parameters.AddWithValue("@ProductId", productId);
                update.Parameters.AddWithValue("@ProductCode", productCode);
                update.Parameters.AddWithValue("@Plu", plu);
                update.Parameters.AddWithValue("@Description", description);
                update.Parameters.AddWithValue("@SaleType", saleType);
                update.Parameters.AddWithValue("@Active", request.Active);
                update.Parameters.AddWithValue("@UpdatedAt", now);
                await update.ExecuteNonQueryAsync();
            }
            else
            {
                await using var insert = new SqlCommand(
                    """
                    INSERT INTO ScalePluLinks
                        (Id, CompanyId, ProductId, ProductCode, Plu, Description, SaleType, Active, LastSyncAt, LastSyncStatus, UpdatedAt)
                    VALUES
                        (@Id, @CompanyId, @ProductId, @ProductCode, @Plu, @Description, @SaleType, @Active, NULL, '', @UpdatedAt);
                    """,
                    db);
                insert.Parameters.AddWithValue("@Id", id);
                insert.Parameters.AddWithValue("@CompanyId", companyId);
                insert.Parameters.AddWithValue("@ProductId", productId);
                insert.Parameters.AddWithValue("@ProductCode", productCode);
                insert.Parameters.AddWithValue("@Plu", plu);
                insert.Parameters.AddWithValue("@Description", description);
                insert.Parameters.AddWithValue("@SaleType", saleType);
                insert.Parameters.AddWithValue("@Active", request.Active);
                insert.Parameters.AddWithValue("@UpdatedAt", now);
                await insert.ExecuteNonQueryAsync();
            }
        }
        catch (Exception ex) when (ex.Message.Contains("uq_scaleplulinks", StringComparison.OrdinalIgnoreCase)
                                   || ex.Message.Contains("duplicate", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("Já existe vínculo com esse PLU ou produto.");
        }

        var links = await ListLinksAsync(companyId);
        return links.First(item => item.Id == id);
    }

    public async Task DeleteLinkAsync(string companyId, string id)
    {
        await using var db = await connection.OpenConnectionAsync();
        await EnsureSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            DELETE FROM ScalePluLinks
            WHERE CompanyId = @CompanyId AND Id = @Id;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@Id", id);
        await command.ExecuteNonQueryAsync();
    }

    public async Task AddLogAsync(
        string companyId,
        string operation,
        string productCode,
        string plu,
        string result,
        string message,
        int durationMs)
    {
        await using var db = await connection.OpenConnectionAsync();
        await EnsureSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            INSERT INTO ScaleSyncLogs
                (Id, CompanyId, Operation, ProductCode, Plu, Result, Message, DurationMs, CreatedAt)
            VALUES
                (@Id, @CompanyId, @Operation, @ProductCode, @Plu, @Result, @Message, @DurationMs, @CreatedAt);
            """,
            db);
        command.Parameters.AddWithValue("@Id", $"slog-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}-{Random.Shared.Next(100, 999)}");
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@Operation", operation.Trim());
        command.Parameters.AddWithValue("@ProductCode", (productCode ?? "").Trim());
        command.Parameters.AddWithValue("@Plu", NormalizePlu(plu));
        command.Parameters.AddWithValue("@Result", result.Trim());
        command.Parameters.AddWithValue("@Message", (message ?? "").Trim());
        command.Parameters.AddWithValue("@DurationMs", Math.Max(0, durationMs));
        command.Parameters.AddWithValue("@CreatedAt", DateTimeOffset.Now);
        await command.ExecuteNonQueryAsync();
    }

    public async Task<List<ScaleSyncLogAD>> ListLogsAsync(string companyId, int limit = 50)
    {
        await using var db = await connection.OpenConnectionAsync();
        await EnsureSchemaAsync(db);
        await using var command = new SqlCommand(
            """
            SELECT Id, CompanyId, Operation, ProductCode, Plu, Result, Message, DurationMs, CreatedAt
            FROM ScaleSyncLogs
            WHERE CompanyId = @CompanyId
            ORDER BY CreatedAt DESC
            LIMIT @Limit;
            """,
            db);
        command.Parameters.AddWithValue("@CompanyId", companyId);
        command.Parameters.AddWithValue("@Limit", Math.Clamp(limit, 1, 200));
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<ScaleSyncLogAD>();
        while (await reader.ReadAsync())
        {
            rows.Add(new ScaleSyncLogAD
            {
                Id = ReadString(reader, "Id"),
                CompanyId = ReadString(reader, "CompanyId"),
                Operation = ReadString(reader, "Operation"),
                ProductCode = ReadString(reader, "ProductCode"),
                Plu = ReadString(reader, "Plu"),
                Result = ReadString(reader, "Result"),
                Message = ReadString(reader, "Message"),
                DurationMs = reader.GetInt32(reader.GetOrdinal("DurationMs")),
                CreatedAt = reader.GetDateTimeOffset(reader.GetOrdinal("CreatedAt"))
            });
        }

        return rows;
    }

    private static string NormalizeAdapter(string? adapter)
    {
        var value = (adapter ?? "file").Trim().ToLowerInvariant();
        return value is "file" or "mgv7" or "mgv-cloud" or "none" ? value : "file";
    }

    private static string NormalizePlu(string? plu)
    {
        var digits = new string((plu ?? "").Where(char.IsDigit).ToArray());
        if (digits.Length == 0) return "";
        if (digits.Length > 6) digits = digits[^6..];
        return digits.PadLeft(6, '0');
    }

    private static async Task EnsureSchemaAsync(SqlConnection db)
    {
        await using var command = new SqlCommand(
            """
            CREATE TABLE IF NOT EXISTS ScaleConfigs (
                CompanyId varchar(40) PRIMARY KEY,
                Enabled boolean NOT NULL DEFAULT false,
                Adapter varchar(20) NOT NULL DEFAULT 'file',
                Prefix varchar(1) NOT NULL DEFAULT '2',
                PluDigits int NOT NULL DEFAULT 6,
                PayloadDigits int NOT NULL DEFAULT 5,
                PayloadMode varchar(10) NOT NULL DEFAULT 'value',
                DepartmentDefault int NOT NULL DEFAULT 1,
                UpdatedAt timestamptz NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS ScalePluLinks (
                Id varchar(40) PRIMARY KEY,
                CompanyId varchar(40) NOT NULL,
                ProductId varchar(40) NOT NULL,
                ProductCode varchar(40) NOT NULL,
                Plu varchar(6) NOT NULL,
                Description varchar(50) NOT NULL DEFAULT '',
                SaleType int NOT NULL DEFAULT 0,
                Active boolean NOT NULL DEFAULT true,
                LastSyncAt timestamptz NULL,
                LastSyncStatus varchar(20) NOT NULL DEFAULT '',
                UpdatedAt timestamptz NOT NULL DEFAULT now()
            );
            CREATE UNIQUE INDEX IF NOT EXISTS uq_scaleplulinks_company_plu
                ON ScalePluLinks (CompanyId, Plu);
            CREATE UNIQUE INDEX IF NOT EXISTS uq_scaleplulinks_company_product
                ON ScalePluLinks (CompanyId, ProductId);
            CREATE INDEX IF NOT EXISTS ix_scaleplulinks_company_code
                ON ScalePluLinks (CompanyId, ProductCode);
            CREATE TABLE IF NOT EXISTS ScaleSyncLogs (
                Id varchar(40) PRIMARY KEY,
                CompanyId varchar(40) NOT NULL,
                Operation varchar(40) NOT NULL,
                ProductCode varchar(40) NOT NULL DEFAULT '',
                Plu varchar(6) NOT NULL DEFAULT '',
                Result varchar(20) NOT NULL,
                Message varchar(500) NOT NULL DEFAULT '',
                DurationMs int NOT NULL DEFAULT 0,
                CreatedAt timestamptz NOT NULL DEFAULT now()
            );
            CREATE INDEX IF NOT EXISTS ix_scalesynclogs_company_created
                ON ScaleSyncLogs (CompanyId, CreatedAt DESC);
            """,
            db);
        await command.ExecuteNonQueryAsync();
    }

    private static ScaleConfigAD MapConfig(SqlDataReader reader) => new()
    {
        CompanyId = ReadString(reader, "CompanyId"),
        Enabled = reader.GetBoolean(reader.GetOrdinal("Enabled")),
        Adapter = ReadString(reader, "Adapter"),
        Prefix = ReadString(reader, "Prefix"),
        PluDigits = reader.GetInt32(reader.GetOrdinal("PluDigits")),
        PayloadDigits = reader.GetInt32(reader.GetOrdinal("PayloadDigits")),
        PayloadMode = ReadString(reader, "PayloadMode"),
        DepartmentDefault = reader.GetInt32(reader.GetOrdinal("DepartmentDefault")),
        UpdatedAt = reader.GetDateTimeOffset(reader.GetOrdinal("UpdatedAt"))
    };

    private static ScalePluLinkAD MapLink(SqlDataReader reader) => new()
    {
        Id = ReadString(reader, "Id"),
        CompanyId = ReadString(reader, "CompanyId"),
        ProductId = ReadString(reader, "ProductId"),
        ProductCode = ReadString(reader, "ProductCode"),
        Plu = ReadString(reader, "Plu"),
        Description = ReadString(reader, "Description"),
        SaleType = reader.GetInt32(reader.GetOrdinal("SaleType")),
        Active = reader.GetBoolean(reader.GetOrdinal("Active")),
        LastSyncAt = reader.IsDBNull(reader.GetOrdinal("LastSyncAt"))
            ? null
            : reader.GetDateTimeOffset(reader.GetOrdinal("LastSyncAt")),
        LastSyncStatus = ReadString(reader, "LastSyncStatus"),
        UpdatedAt = reader.GetDateTimeOffset(reader.GetOrdinal("UpdatedAt"))
    };

    private static string ReadString(SqlDataReader reader, string name)
    {
        var ordinal = reader.GetOrdinal(name);
        return reader.IsDBNull(ordinal) ? "" : reader.GetString(ordinal);
    }
}
