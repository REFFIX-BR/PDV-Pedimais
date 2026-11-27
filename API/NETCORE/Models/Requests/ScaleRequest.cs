/**
 * Arquivo: API/NETCORE/Models/Requests/ScaleRequest.cs
 * Objetivo: contratos HTTP da integração de balança.
 */
namespace HORUSPDV_API.Models.Requests;

public class ScaleConfigRequest
{
    public bool Enabled { get; set; }
    public string Adapter { get; set; } = "file";
    public string Prefix { get; set; } = "2";
    public int PluDigits { get; set; } = 6;
    public int PayloadDigits { get; set; } = 5;
    public string PayloadMode { get; set; } = "value";
    public int DepartmentDefault { get; set; } = 1;
}

public class ScalePluLinkRequest
{
    public string ProductId { get; set; } = "";
    public string ProductCode { get; set; } = "";
    public string Plu { get; set; } = "";
    public string Description { get; set; } = "";
    public int SaleType { get; set; }
    public bool Active { get; set; } = true;
}
