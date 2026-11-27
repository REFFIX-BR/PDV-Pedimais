/**
 * Arquivo: API/NETCORE/Controllers/Scale/ScaleController.cs
 * Objetivo: expõe configuração, vínculos PLU e logs da integração de balança.
 */
using HORUSPDV_API.Models.Requests;
using HORUSPDV_API.Models.Response;
using HORUSPDV_API.Repositories.DatabaseAccess;
using HORUSPDV_API.Services.Security;
using Microsoft.AspNetCore.Mvc;
using System.Diagnostics;

namespace HORUSPDV_API.Controllers.Scale;

[ApiController]
[Route("api/[controller]")]
public class ScaleController(ScaleAB scaleAB) : ControllerBase
{
    [HttpGet("config")]
    [HorusAuthorizeRoles("administrador", "caixa", "atendente")]
    public async Task<IActionResult> GetConfig()
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        }

        var config = await scaleAB.GetConfigAsync(currentUser.CompanyId);
        return Ok(new ApiResponse<object>
        {
            Success = true,
            Message = "Configuração de balança obtida.",
            Data = config
        });
    }

    [HttpPut("config")]
    [HorusAuthorizeRoles("administrador")]
    public async Task<IActionResult> SaveConfig([FromBody] ScaleConfigRequest request)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        }

        try
        {
            var sw = Stopwatch.StartNew();
            var config = await scaleAB.SaveConfigAsync(currentUser.CompanyId, request ?? new ScaleConfigRequest());
            sw.Stop();
            await scaleAB.AddLogAsync(
                currentUser.CompanyId,
                "save-config",
                "",
                "",
                "success",
                config.Enabled ? "Integração ativada." : "Integração desativada.",
                (int)sw.ElapsedMilliseconds);
            return Ok(new ApiResponse<object>
            {
                Success = true,
                Message = "Configuração de balança salva.",
                Data = config
            });
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
        }
    }

    [HttpGet("links")]
    [HorusAuthorizeRoles("administrador", "caixa", "atendente")]
    public async Task<IActionResult> ListLinks()
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        }

        var rows = await scaleAB.ListLinksAsync(currentUser.CompanyId);
        return Ok(new ApiResponse<object>
        {
            Success = true,
            Message = "Vínculos PLU obtidos.",
            Data = rows
        });
    }

    [HttpPost("links")]
    [HorusAuthorizeRoles("administrador")]
    public async Task<IActionResult> UpsertLink([FromBody] ScalePluLinkRequest request)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        }

        try
        {
            var sw = Stopwatch.StartNew();
            var link = await scaleAB.UpsertLinkAsync(currentUser.CompanyId, request ?? new ScalePluLinkRequest());
            sw.Stop();
            await scaleAB.AddLogAsync(
                currentUser.CompanyId,
                "upsert-plu",
                link.ProductCode,
                link.Plu,
                "success",
                "Vínculo PLU salvo.",
                (int)sw.ElapsedMilliseconds);
            return Ok(new ApiResponse<object>
            {
                Success = true,
                Message = "Vínculo PLU salvo.",
                Data = link
            });
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new ApiResponse<object> { Success = false, Message = ex.Message });
        }
    }

    [HttpDelete("links/{id}")]
    [HorusAuthorizeRoles("administrador")]
    public async Task<IActionResult> DeleteLink(string id)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        }

        await scaleAB.DeleteLinkAsync(currentUser.CompanyId, id);
        await scaleAB.AddLogAsync(currentUser.CompanyId, "delete-plu", "", "", "success", "Vínculo removido.", 0);
        return Ok(new ApiResponse<object> { Success = true, Message = "Vínculo removido." });
    }

    [HttpGet("logs")]
    [HorusAuthorizeRoles("administrador")]
    public async Task<IActionResult> ListLogs([FromQuery] int limit = 50)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        }

        var rows = await scaleAB.ListLogsAsync(currentUser.CompanyId, limit);
        return Ok(new ApiResponse<object>
        {
            Success = true,
            Message = "Logs de balança obtidos.",
            Data = rows
        });
    }

    [HttpPost("export/log")]
    [HorusAuthorizeRoles("administrador")]
    public async Task<IActionResult> LogExport([FromBody] ScaleExportLogRequest? request)
    {
        var currentUser = GetCurrentUser();
        if (currentUser is null)
        {
            return Unauthorized(new ApiResponse<object> { Success = false, Message = "Sessão não encontrada." });
        }

        var count = request?.ItemCount ?? 0;
        await scaleAB.AddLogAsync(
            currentUser.CompanyId,
            "export-itensmgv",
            "",
            "",
            "success",
            $"Arquivo Itensmgv.txt gerado com {count} item(ns).",
            Math.Max(0, request?.DurationMs ?? 0));
        return Ok(new ApiResponse<object> { Success = true, Message = "Exportação registrada." });
    }

    private AuthenticatedUser? GetCurrentUser()
        => HttpContext.Items["CurrentUser"] as AuthenticatedUser;
}

public class ScaleExportLogRequest
{
    public int ItemCount { get; set; }
    public int DurationMs { get; set; }
}
