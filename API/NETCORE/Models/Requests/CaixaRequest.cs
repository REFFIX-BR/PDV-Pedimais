/**
 * Arquivo: API/NETCORE/Models/Requests/CaixaRequest.cs
 * Objetivo: define contrato de entrada para operações de abertura, fechamento e status de caixa.
 * Entradas esperadas: recebe dados serializados do frontend nas ações da API.
 */
namespace HORUSPDV_API.Models.Requests;

public class AbrirCaixaRequest
{
    public string OpeningAmount { get; set; } = "0,00";
    public string MachineId { get; set; } = "";
    public string TerminalCode { get; set; } = "";
}

public class ClaimTerminalRequest
{
    public string MachineId { get; set; } = "";
}

public class FecharCaixaRequest
{
    public string ClosingAmount { get; set; } = "0,00";
    public string Note { get; set; } = "";
}

public class MovimentoCaixaRequest
{
    public string Amount { get; set; } = "0,00";
    public string Reason { get; set; } = "";
}
