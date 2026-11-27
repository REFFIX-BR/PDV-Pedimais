/**
 * Arquivo: API/NETCORE/Repositories/DataAccess/ScaleAD.cs
 * Objetivo: modelos de configuração, vínculo PLU e log da integração de balança.
 */
namespace HORUSPDV_API.Repositories.DataAccess;

public class ScaleConfigAD
{
    public string CompanyId { get; set; } = "";
    public bool Enabled { get; set; }
    public string Adapter { get; set; } = "file";
    public string Prefix { get; set; } = "2";
    public int PluDigits { get; set; } = 6;
    public int PayloadDigits { get; set; } = 5;
    public string PayloadMode { get; set; } = "value";
    public int DepartmentDefault { get; set; } = 1;
    public DateTimeOffset UpdatedAt { get; set; }
}

public class ScalePluLinkAD
{
    public string Id { get; set; } = "";
    public string CompanyId { get; set; } = "";
    public string ProductId { get; set; } = "";
    public string ProductCode { get; set; } = "";
    public string Plu { get; set; } = "";
    public string Description { get; set; } = "";
    public int SaleType { get; set; }
    public bool Active { get; set; } = true;
    public DateTimeOffset? LastSyncAt { get; set; }
    public string LastSyncStatus { get; set; } = "";
    public DateTimeOffset UpdatedAt { get; set; }
}

public class ScaleSyncLogAD
{
    public string Id { get; set; } = "";
    public string CompanyId { get; set; } = "";
    public string Operation { get; set; } = "";
    public string ProductCode { get; set; } = "";
    public string Plu { get; set; } = "";
    public string Result { get; set; } = "";
    public string Message { get; set; } = "";
    public int DurationMs { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}
